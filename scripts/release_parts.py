"""Create numbered draft-release assets and their SHA-256 list from a verified archive."""
import hashlib
from pathlib import Path

def split_archive(archive: Path, part_bytes: int = 1900 * 1024 * 1024):
    if not 0 < part_bytes < 2**31:
        raise ValueError("Part size must be below the release asset limit")
    result = []
    with archive.open("rb") as source:
        while chunk := source.read(min(1024 * 1024, part_bytes)):
            part = archive.with_name(f"{archive.name}.{len(result) + 1:03}")
            remain = part_bytes
            digest = hashlib.sha256()
            with part.open("xb") as output:
                while chunk:
                    output.write(chunk)
                    digest.update(chunk)
                    remain -= len(chunk)
                    if not remain:
                        break
                    chunk = source.read(min(1024 * 1024, remain))
            result.append((part, "application/octet-stream", digest.hexdigest()))
    checks = archive.with_name(archive.name + ".parts.sha256")
    data = "".join(f"{digest}  {file.name}\n" for file, _, digest in result).encode("utf-8")
    with checks.open("xb") as output:
        output.write(data)
    return [*result, (checks, "text/plain", hashlib.sha256(data).hexdigest())]
