"""Self-contained BTC (Bi-directional Transformer for Chord Recognition) model."""

from __future__ import annotations

import math
from os import PathLike
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import yaml

ROOT_LIST = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
QUALITY_LIST = [
    "min",
    "maj",
    "dim",
    "aug",
    "min6",
    "maj6",
    "min7",
    "minmaj7",
    "maj7",
    "7",
    "dim7",
    "hdim7",
    "sus2",
    "sus4",
]

DEFAULT_BTC_CONFIG: dict[str, Any] = {
    "mp3": {"song_hz": 22050, "inst_len": 10.0, "skip_interval": 5.0},
    "feature": {"n_bins": 144, "bins_per_octave": 24, "hop_length": 2048, "large_voca": True},
    "model": {
        "feature_size": 144,
        "timestep": 108,
        "num_chords": 170,
        "input_dropout": 0.2,
        "layer_dropout": 0.2,
        "attention_dropout": 0.2,
        "relu_dropout": 0.2,
        "num_layers": 8,
        "num_heads": 4,
        "hidden_size": 128,
        "total_key_depth": 128,
        "total_value_depth": 128,
        "filter_size": 128,
        "loss": "ce",
        "probs_out": False,
    },
}


def idx2voca_chord() -> dict[int, str]:
    """Return the 170-class vocabulary mapping used by btc_model_large_voca.pt."""
    mapping: dict[int, str] = {169: "N", 168: "X"}
    for idx in range(168):
        root = ROOT_LIST[idx // 14]
        quality = QUALITY_LIST[idx % 14]
        mapping[idx] = root if (idx % 14 == 1) else f"{root}:{quality}"
    return mapping


def load_btc_config(config_path: Path | None = None, large_voca: bool = True) -> dict[str, Any]:
    """Load BTC hyperparameters from YAML or fall back to built-in defaults."""
    if config_path is not None and config_path.exists():
        with config_path.open("r", encoding="utf-8") as fh:
            cfg = yaml.safe_load(fh)
    else:
        cfg = {k: dict(v) for k, v in DEFAULT_BTC_CONFIG.items()}

    if large_voca:
        cfg["model"]["num_chords"] = 170
        cfg["feature"]["large_voca"] = True
    return cfg


def _safe_numpy_globals() -> list[Any]:
    """Allow only NumPy scalar/array types present in legacy BTC checkpoints."""
    from numpy.core.multiarray import _reconstruct as numpy_reconstruct
    from numpy.core.multiarray import scalar as numpy_scalar

    scalar_types = (
        np.bool_,
        np.int8,
        np.int16,
        np.int32,
        np.int64,
        np.uint8,
        np.uint16,
        np.uint32,
        np.uint64,
        np.float16,
        np.float32,
        np.float64,
        np.complex64,
        np.complex128,
    )
    safe_types: list[Any] = [
        (numpy_reconstruct, "numpy.core.multiarray._reconstruct"),
        (numpy_reconstruct, "numpy._core.multiarray._reconstruct"),
        (numpy_scalar, "numpy.core.multiarray.scalar"),
        (numpy_scalar, "numpy._core.multiarray.scalar"),
        np.ndarray,
        np.dtype,
    ]
    for scalar_type in scalar_types:
        safe_types.append(scalar_type)
        safe_types.append(type(np.dtype(scalar_type)))
    return safe_types


def safe_torch_load(
    source: str | PathLike[str],
    map_location: str | torch.device | None = "cpu",
) -> Any:
    """Load a BTC checkpoint with PyTorch's restricted weights_only unpickler."""
    safe_globals = getattr(torch.serialization, "safe_globals", None)
    if safe_globals is None:
        raise RuntimeError("safe_torch_load requires PyTorch with weights_only safe_globals support")
    with safe_globals(_safe_numpy_globals()):
        return torch.load(source, map_location=map_location, weights_only=True)


def _gen_bias_mask(max_length: int) -> torch.Tensor:
    np_mask = np.triu(np.full([max_length, max_length], -np.inf, dtype=np.float32), 1)
    return torch.from_numpy(np_mask).unsqueeze(0).unsqueeze(1)


def _gen_timing_signal(
    length: int, channels: int, min_timescale: float = 1.0, max_timescale: float = 1.0e4
) -> torch.Tensor:
    position = np.arange(length, dtype=np.float64)
    num_timescales = channels // 2
    log_timescale_increment = math.log(float(max_timescale) / float(min_timescale)) / (
        float(num_timescales) - 1
    )
    inv_timescales = min_timescale * np.exp(
        np.arange(num_timescales, dtype=np.float64) * -log_timescale_increment
    )
    scaled_time = np.expand_dims(position, 1) * np.expand_dims(inv_timescales, 0)
    signal = np.concatenate([np.sin(scaled_time), np.cos(scaled_time)], axis=1)
    signal = np.pad(signal, [[0, 0], [0, channels % 2]], "constant", constant_values=[0.0, 0.0])
    signal = signal.reshape([1, length, channels]).astype(np.float32)
    return torch.from_numpy(signal)


class LayerNorm(nn.Module):
    def __init__(self, features: int, eps: float = 1e-6):
        super().__init__()
        self.gamma = nn.Parameter(torch.ones(features))
        self.beta = nn.Parameter(torch.zeros(features))
        self.eps = eps

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        mean = x.mean(-1, keepdim=True)
        std = x.std(-1, keepdim=True)
        return self.gamma * (x - mean) / (std + self.eps) + self.beta


class OutputLayer(nn.Module):
    def __init__(self, hidden_size: int, output_size: int, probs_out: bool = False):
        super().__init__()
        self.output_size = output_size
        self.output_projection = nn.Linear(hidden_size, output_size)
        self.probs_out = probs_out
        self.lstm = nn.LSTM(
            input_size=hidden_size,
            hidden_size=int(hidden_size / 2),
            batch_first=True,
            bidirectional=True,
        )
        self.hidden_size = hidden_size


class SoftmaxOutputLayer(OutputLayer):
    def predict_topk(self, hidden: torch.Tensor, k: int = 5):
        k = min(k, self.output_size)
        logits = self.output_projection(hidden)
        probs = F.softmax(logits, -1)
        return torch.topk(probs, k, dim=-1)

    def forward(self, hidden: torch.Tensor):
        if self.probs_out:
            return self.output_projection(hidden)
        _, indices = self.predict_topk(hidden, k=2)
        return indices[:, :, 0], indices[:, :, 1]


class MultiHeadAttention(nn.Module):
    def __init__(
        self,
        input_depth: int,
        total_key_depth: int,
        total_value_depth: int,
        output_depth: int,
        num_heads: int,
        bias_mask: torch.Tensor | None = None,
        dropout: float = 0.0,
        attention_map: bool = False,
    ):
        super().__init__()
        if total_key_depth % num_heads != 0:
            raise ValueError(f"Key depth ({total_key_depth}) must be divisible by heads ({num_heads}).")
        if total_value_depth % num_heads != 0:
            raise ValueError(f"Value depth ({total_value_depth}) must be divisible by heads ({num_heads}).")

        self.attention_map = attention_map
        self.num_heads = num_heads
        self.query_scale = (total_key_depth // num_heads) ** -0.5
        self.bias_mask = bias_mask

        self.query_linear = nn.Linear(input_depth, total_key_depth, bias=False)
        self.key_linear = nn.Linear(input_depth, total_key_depth, bias=False)
        self.value_linear = nn.Linear(input_depth, total_value_depth, bias=False)
        self.output_linear = nn.Linear(total_value_depth, output_depth, bias=False)
        self.dropout = nn.Dropout(dropout)
        self.use_sdpa = not attention_map and hasattr(F, "scaled_dot_product_attention")

    def _split_heads(self, x: torch.Tensor) -> torch.Tensor:
        b, seq_len, depth = x.shape
        return x.view(b, seq_len, self.num_heads, depth // self.num_heads).permute(0, 2, 1, 3)

    def _merge_heads(self, x: torch.Tensor) -> torch.Tensor:
        b, _, seq_len, head_dim = x.shape
        return x.permute(0, 2, 1, 3).contiguous().view(b, seq_len, head_dim * self.num_heads)

    def forward(self, queries: torch.Tensor, keys: torch.Tensor, values: torch.Tensor):
        queries = self._split_heads(self.query_linear(queries))
        keys = self._split_heads(self.key_linear(keys))
        values = self._split_heads(self.value_linear(values))

        if not self.use_sdpa:
            queries = queries * self.query_scale

        q_len = queries.shape[-2]
        k_len = keys.shape[-2]
        attn_mask = (
            self.bias_mask[:, :, :q_len, :k_len].type_as(queries)
            if self.bias_mask is not None
            else None
        )

        weights = None
        if self.use_sdpa:
            contexts = F.scaled_dot_product_attention(
                queries,
                keys,
                values,
                attn_mask=attn_mask,
                dropout_p=self.dropout.p if self.training else 0.0,
            )
        else:
            logits = torch.matmul(queries, keys.permute(0, 1, 3, 2))
            if attn_mask is not None:
                logits = logits + attn_mask
            weights = F.softmax(logits, dim=-1)
            contexts = torch.matmul(self.dropout(weights), values)

        outputs = self.output_linear(self._merge_heads(contexts))
        if self.attention_map:
            return outputs, weights
        return outputs


class Conv(nn.Module):
    def __init__(self, input_size: int, output_size: int, kernel_size: int, pad_type: str):
        super().__init__()
        padding = (
            (kernel_size - 1, 0)
            if pad_type == "left"
            else (kernel_size // 2, (kernel_size - 1) // 2)
        )
        self.pad = nn.ConstantPad1d(padding, 0)
        self.conv = nn.Conv1d(input_size, output_size, kernel_size=kernel_size, padding=0)

    def forward(self, inputs: torch.Tensor) -> torch.Tensor:
        return self.conv(self.pad(inputs.permute(0, 2, 1))).permute(0, 2, 1)


class PositionwiseFeedForward(nn.Module):
    def __init__(
        self,
        input_depth: int,
        filter_size: int,
        output_depth: int,
        layer_config: str = "ll",
        padding: str = "left",
        dropout: float = 0.0,
    ):
        super().__init__()
        layers = []
        sizes = (
            [(input_depth, filter_size)]
            + [(filter_size, filter_size)] * (len(layer_config) - 2)
            + [(filter_size, output_depth)]
        )
        for lc, s in zip(list(layer_config), sizes):
            if lc == "l":
                layers.append(nn.Linear(*s))
            elif lc == "c":
                layers.append(Conv(*s, kernel_size=3, pad_type=padding))
            else:
                raise ValueError(f"Unknown layer type {lc}")

        self.layers = nn.ModuleList(layers)
        self.relu = nn.ReLU()
        self.dropout = nn.Dropout(dropout)

    def forward(self, inputs: torch.Tensor) -> torch.Tensor:
        x = inputs
        for layer in self.layers:
            x = self.dropout(self.relu(layer(x)))
        return x


class self_attention_block(nn.Module):
    def __init__(
        self,
        hidden_size: int,
        total_key_depth: int,
        total_value_depth: int,
        filter_size: int,
        num_heads: int,
        bias_mask: torch.Tensor | None = None,
        layer_dropout: float = 0.0,
        attention_dropout: float = 0.0,
        relu_dropout: float = 0.0,
        attention_map: bool = False,
    ):
        super().__init__()
        self.attention_map = attention_map
        self.multi_head_attention = MultiHeadAttention(
            hidden_size,
            total_key_depth,
            total_value_depth,
            hidden_size,
            num_heads,
            bias_mask,
            attention_dropout,
            attention_map,
        )
        self.positionwise_convolution = PositionwiseFeedForward(
            hidden_size, filter_size, hidden_size, layer_config="cc", padding="both", dropout=relu_dropout
        )
        self.dropout = nn.Dropout(layer_dropout)
        self.layer_norm_mha = LayerNorm(hidden_size)
        self.layer_norm_ffn = LayerNorm(hidden_size)

    def forward(self, inputs: torch.Tensor):
        x = inputs
        x_norm = self.layer_norm_mha(x)
        if self.attention_map:
            y, weights = self.multi_head_attention(x_norm, x_norm, x_norm)
        else:
            y = self.multi_head_attention(x_norm, x_norm, x_norm)
            weights = None
        x = self.dropout(x + y)
        y = self.dropout(x + self.positionwise_convolution(self.layer_norm_ffn(x)))
        if self.attention_map:
            return y, weights
        return y


class bi_directional_self_attention(nn.Module):
    def __init__(
        self,
        hidden_size: int,
        total_key_depth: int,
        total_value_depth: int,
        filter_size: int,
        num_heads: int,
        max_length: int,
        layer_dropout: float = 0.0,
        attention_dropout: float = 0.0,
        relu_dropout: float = 0.0,
        attention_map: bool = True,
    ):
        super().__init__()
        self.attention_map = attention_map
        self.weights_list: list[Any] = []
        k_depth = total_key_depth or hidden_size
        v_depth = total_value_depth or hidden_size
        mask = _gen_bias_mask(max_length)

        self.attn_block = self_attention_block(
            hidden_size, k_depth, v_depth, filter_size, num_heads, mask,
            layer_dropout, attention_dropout, relu_dropout, attention_map,
        )
        self.backward_attn_block = self_attention_block(
            hidden_size, k_depth, v_depth, filter_size, num_heads,
            torch.transpose(mask, dim0=2, dim1=3),
            layer_dropout, attention_dropout, relu_dropout, attention_map,
        )
        self.linear = nn.Linear(hidden_size * 2, hidden_size)

    def forward(self, inputs):
        x, weights_acc = inputs
        if self.attention_map:
            fwd_out, fwd_weights = self.attn_block(x)
            bwd_out, bwd_weights = self.backward_attn_block(x)
        else:
            fwd_out = self.attn_block(x)
            bwd_out = self.backward_attn_block(x)
            fwd_weights = bwd_weights = None

        y = self.linear(torch.cat((fwd_out, bwd_out), dim=2))
        if not self.attention_map:
            return y, []
        self.weights_list = weights_acc
        self.weights_list.append(fwd_weights)
        self.weights_list.append(bwd_weights)
        return y, self.weights_list


class bi_directional_self_attention_layers(nn.Module):
    def __init__(
        self,
        embedding_size: int,
        hidden_size: int,
        num_layers: int,
        num_heads: int,
        total_key_depth: int,
        total_value_depth: int,
        filter_size: int,
        max_length: int = 100,
        input_dropout: float = 0.0,
        layer_dropout: float = 0.0,
        attention_dropout: float = 0.0,
        relu_dropout: float = 0.0,
        attention_map: bool = True,
    ):
        super().__init__()
        self.timing_signal = _gen_timing_signal(max_length, hidden_size)
        self.embedding_proj = nn.Linear(embedding_size, hidden_size, bias=False)
        self.self_attn_layers = nn.Sequential(
            *[
                bi_directional_self_attention(
                    hidden_size,
                    total_key_depth or hidden_size,
                    total_value_depth or hidden_size,
                    filter_size,
                    num_heads,
                    max_length,
                    layer_dropout,
                    attention_dropout,
                    relu_dropout,
                    attention_map,
                )
                for _ in range(num_layers)
            ]
        )
        self.layer_norm = LayerNorm(hidden_size)
        self.input_dropout = nn.Dropout(input_dropout)

    def forward(self, inputs: torch.Tensor):
        x = self.embedding_proj(self.input_dropout(inputs))
        x = x + self.timing_signal[:, : inputs.shape[1], :].type_as(inputs)
        y, weights_list = self.self_attn_layers((x, []))
        return self.layer_norm(y), weights_list


class BTC_model(nn.Module):
    def __init__(self, config: dict[str, Any]):
        super().__init__()
        self.timestep = config["timestep"]
        self.probs_out = config["probs_out"]
        self.self_attn_layers = bi_directional_self_attention_layers(
            config["feature_size"],
            config["hidden_size"],
            config["num_layers"],
            config["num_heads"],
            config["total_key_depth"],
            config["total_value_depth"],
            config["filter_size"],
            config["timestep"],
            config["input_dropout"],
            config["layer_dropout"],
            config["attention_dropout"],
            config["relu_dropout"],
        )
        self.output_layer = SoftmaxOutputLayer(
            hidden_size=config["hidden_size"],
            output_size=config["num_chords"],
            probs_out=config["probs_out"],
        )
