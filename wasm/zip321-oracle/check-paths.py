"""Check all bytes of the shipped oracle, including Rust panic strings."""
import os
from pathlib import Path
import re
import sys

binary = Path(__file__).parent / "pkg/zip321_oracle_bg.wasm"
data = binary.read_bytes()
if sys.argv[1:] == ["--normalize-stdlib"]:
    # Rust's precompiled std objects ignore downstream remap-path-prefix.
    # Only relabel their synthetic, hash-qualified source names. Keep data
    # offsets and Rust string lengths unchanged.
    for prefix, alias in [(b"/rustc/", b"stdlib/"), (b"/cargo/registry/", b"stdlib/external/")]:
        assert len(prefix) == len(alias)
        data = re.sub(prefix + rb"(?=[a-f0-9]{16,40}/)", alias, data)

paths = [Path.home(), Path.cwd(), binary.resolve().parent.parent]
if os.environ.get("CARGO_HOME"):
    paths.append(Path(os.environ["CARGO_HOME"]).resolve())
for path in paths:
    if len(path.parts) > 1 and os.fsencode(path) in data:
        sys.exit("Build host directory in WASM")
if re.search(rb"(?i)([a-z]:[\\/]|/(home|root|users|mnt|tmp|private|var|opt|usr|build|runner|rustc)/|[.]cargo[/\\]|registry[/\\]src|/cargo/registry/)", data):
    sys.exit("Unexpected path in WASM")
if sys.argv[1:] == ["--normalize-stdlib"]:
    binary.write_bytes(data)
print("Path check passed")
