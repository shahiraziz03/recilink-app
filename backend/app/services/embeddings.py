"""
Local text embeddings via fastembed (ONNX, no PyTorch, runs offline).

Model: paraphrase-multilingual-MiniLM-L12-v2 (384-dim, multilingual) so
bilingual ingredient names work — e.g. "santan" matches "coconut milk". It's
a symmetric model, so queries and passages are embedded the same way.
"""
from functools import lru_cache
from typing import Iterable

MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
EMBED_DIM = 384


@lru_cache(maxsize=1)
def _model():
    # Imported lazily so the app doesn't pay the load cost unless embeddings
    # are actually used (and so importing the model module never fails at boot).
    from fastembed import TextEmbedding
    return TextEmbedding(model_name=MODEL_NAME)


def embed_query(text: str) -> list[float]:
    """Embed a single search query (an ingredient name)."""
    return next(iter(embed_passages([text])))


def embed_passages(texts: Iterable[str]) -> list[list[float]]:
    """Embed a batch of texts (product names or queries)."""
    return [v.tolist() for v in _model().embed(list(texts))]
