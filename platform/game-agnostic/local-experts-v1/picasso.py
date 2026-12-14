"""Install a pinned MLX snapshot, or check it offline before rendering."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

here = Path(__file__).resolve().parent
spec = json.loads((here / 'registry.json').read_text())['picasso']
repo, rev = spec['model'], spec['revision']
root = Path.home() / '.sentinel-grid' / rev / repo.split('/')[-1]
manifest = here / 'picasso.lock.json'


def verify(path, item):
    if not path.is_file() or path.stat().st_size != item['size']:
        return False
    with path.open('rb') as f:
        if 'lfs' in item:
            return hashlib.file_digest(f, 'sha256').hexdigest() == item['lfs']['sha256']
        return hashlib.sha1(f"blob {item['size']}\0".encode() + f.read()).hexdigest() == item['blobId']


def snapshot(install):
    lock = json.loads(manifest.read_text())
    if lock['revision'] != rev or lock['model'] != repo:
        raise ValueError('Snapshot lock mismatch')
    for item in lock['files']:
        name = item['rfilename']
        path = root / name
        if verify(path, item):
            continue
        if not install:
            raise ValueError('Missing or changed weights: ' + name)
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(path.suffix + '.partial')
        if shutil.disk_usage(root).free < item['size'] + 3 * 1024**3:
            raise OSError('Insufficient free disk space for ' + name)
        print('Downloading', name, flush=True)
        url = f'https://huggingface.co/{repo}/resolve/{rev}/{name}'
        size = item['size']
        start = partial.stat().st_size if partial.exists() else 0
        chunk = 8 * 1024**2

        def fetch(offset):
            end = min(offset + chunk, size) - 1
            for attempt in range(5):
                try:
                    block = subprocess.check_output(['curl', '--http1.1', '-fsSL', '--max-time', '300',
                                                     '--range', f'{offset}-{end}', url])
                    if len(block) == end - offset + 1:
                        return block
                except subprocess.CalledProcessError:
                    if attempt == 4:
                        raise
            raise ValueError('Incomplete range: ' + name)

        with partial.open('ab') as f, ThreadPoolExecutor(max_workers=8) as pool:
            for first in range(start, size, 8 * chunk):
                offsets = range(first, min(first + 8 * chunk, size), chunk)
                for block in pool.map(fetch, offsets):
                    f.write(block)
        if not verify(partial, item):
            raise ValueError('Digest mismatch: ' + name)
        partial.rename(path)


def render(prompt, seed):
    from uuid import uuid4
    from PIL import Image
    images = root.parents[1] / 'renders'
    images.mkdir(mode=0o700, exist_ok=True)
    output = images / f'picasso-{seed}-{uuid4().hex}.png'
    subprocess.run([
        str(here / '.venv/bin/mflux-generate-flux2'),
        '--model', str(root), '--base-model', 'flux2-klein-4b',
        '--compute-precision', 'float16', '--steps', '4', '--width', '512', '--height', '512',
        '--mlx-cache-limit-gb', '1', '--seed', str(seed), '--prompt=' + prompt,
        '--no-exif', '--output', str(output)
    ], check=True, stdout=sys.stderr)
    with Image.open(output) as image:
        image.verify()
    print(output)


if __name__ == '__main__':
    snapshot(sys.argv[1:] == ['install'])
    if sys.argv[1:2] == ['render']:
        render(sys.argv[2], int(sys.argv[3]))
    else:
        print(root)
