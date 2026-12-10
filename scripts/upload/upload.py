"""Uploads the prepared models and their model card to Hugging Face, and prints the new commit.

Usage: python scripts/upload/upload.py <folder>, with the HF_TOKEN environment variable set.
"""

import os
import sys

from huggingface_hub import HfApi

REPOSITORY = "hyperraccoon/homr-web"


def main() -> None:
    token = os.environ.get("HF_TOKEN", "")
    if not token:
        sys.exit("The HF_TOKEN repository secret is missing.")
    folder = sys.argv[1]
    commit = HfApi(token=token).upload_folder(
        repo_id=REPOSITORY,
        repo_type="model",
        folder_path=folder,
        allow_patterns=["*.onnx", "README.md"],
        commit_message="Upload homr's models, unchanged, from its GitHub release",
    )
    print(commit.oid)


if __name__ == "__main__":
    main()
