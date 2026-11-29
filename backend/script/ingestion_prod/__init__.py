"""Bulk ingestion of a local corpus into a workspace (``python -m script.ingestion_prod``).

A local, in-process script: documents are created UNPUBLISHED in their folders
through the same services as the API and processed by this process's bulk lane
with the model profile in ``.env.ingestion``. See ``README.md``.
"""
