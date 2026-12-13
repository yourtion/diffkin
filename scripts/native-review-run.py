"""Opt-in native UI acceptance. Sends two fixed source diffs to a real HTTPS model."""

import argparse
import getpass
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
VERSIONS = (
    ('744c28e82c8718c4bc6b47ceb92d322bc77c3944', ['LocalReview.tsx']),
    ('9599d19b77ecd7b6c6e161811d5f7656a3df0b7c', ['LocalReview.tsx', 'ReviewShare.tsx']),
)


def fixture(repo, dependencies=False,rollup=False):
    def git(*args):
        return subprocess.check_output(['git', '-C', repo, *args], text=True).strip()

    git('init', '-q')
    commits = []
    if dependencies:
        (repo / '.diffkin.toml').write_text('[ai.review]\nignore=["extra.ts"]')
    for rev, paths in VERSIONS:
        for path in paths:
            data = subprocess.check_output(
                ['git', 'show', f'{rev}:apps/desktop/src/components/{path}'], cwd=ROOT
            )
            if path == 'ReviewShare.tsx':
                data += b'// TODO: verify export privacy\n'
            dest = repo / path
            if dependencies:
                if path == 'ReviewShare.tsx':
                    dest = repo / 'sharing' / path
                    dest.parent.mkdir(exist_ok=True)
                else:
                    data = data.replace(b'from "./ReviewShare"', b'from "./sharing/ReviewShare"')
            if rollup:
                if path=="ReviewShare.tsx":
                    dest=repo/'sharing'/path
                    dest.parent.mkdir(exist_ok=True)
                    data=b'// Export must omit private paths.\nexport const exportReport = (path: string) => JSON.stringify({path});\n'
                else:
                    data=b'export const allowed = (age:number) => age >= 18;\n' if len(paths)==1 else b'// Only adults may enter.\nexport const allowed = (age:number) => age >= 17;\n'
            dest.write_bytes(data)
        if rollup and len(paths)>1:
            (repo/'safe.ts').write_text('export const double = (n: number) => n * 2;\n')
        if dependencies and len(paths)>1:
            (repo / 'demo.generated.ts').write_text('export const OMIT_ME = 42')
            (repo / 'README.md').write_text('SHARE_CONTEXT: exports omit paths by default')
            (repo / 'Cargo.lock').write_text('[[package]]\nname = "demo"\nversion = "1.2.3"\nchecksum = "OMIT_ME"\n')
            (repo / 'extra.ts').write_text('export const OMIT_ME = 43')
        git('add', '.', ':!.diffkin.toml')
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
            '-c', 'commit.gpgSign=false', 'commit', '-qm', rev)
        commits.append(git('rev-parse', 'HEAD'))
    return dict(repository=str(repo), mode='commits', base=commits[0], head=commits[1])


def observe(process, output):
    start = changed = time.monotonic()
    last = None
    while True:
        exited = process.poll() is not None
        try:
            current = json.loads(output.read_text())
        except (FileNotFoundError, ValueError):
            current = None
        if current and last != current:
            last = current
            changed = time.monotonic()
            print(f'{changed - start:.1f}s', json.dumps(last, ensure_ascii=False), flush=True)
        if exited:
            return process.returncode == 0 and bool(last and last.get('complete'))
        limit = {'baseline':150,'rollup-batches':290,'rollup-send':150,'brief-send': 150, 'stream': 150, 'quiz-send': 310, 'quiz-stream': 310, 'overview-send': 145, 'explain-send': 145}.get((last or {}).get('stage'), 45)
        if time.monotonic() - changed > limit:
            raise SystemExit('No progress in native UI. Check the last stage and window visibility.')
        time.sleep(0.25)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_url')
    parser.add_argument('model')
    parser.add_argument('--stream-protocol', choices=['responses', 'chat'])
    parser.add_argument('--service-id', help='Existing profile in the isolated benchmark app')
    parser.add_argument('--check-service', action='store_true')
    parser.add_argument('--reading-only', action='store_true', help='Stream overview and file explanation using the previously selected service')
    parser.add_argument('--dependencies', action='store_true', help='Compare directory and dependency previews and verify session reuse')
    parser.add_argument('--rollup',action='store_true')
    args = parser.parse_args()
    if args.rollup and (args.dependencies or not args.service_id or not args.stream_protocol or args.check_service or args.reading_only):
        parser.error('rollup requires a saved streaming service and a separate review flow')
    if args.dependencies and (not args.service_id or not args.stream_protocol or args.check_service or args.reading_only):
        parser.error('--dependencies requires a saved streaming service and the review flow')
    if args.reading_only and (not args.service_id or not args.stream_protocol or args.check_service):
        parser.error('--reading-only requires --service-id and --stream-protocol without --check-service')
    if args.check_service and not args.service_id:
        parser.error('--check-service requires --service-id')
    url = urlsplit(args.base_url)
    if url.scheme != 'https' or not url.hostname or url.username is not None or url.query or url.fragment:
        parser.error('Use an HTTPS API base URL without credentials, query or fragment.')
    binary = ROOT / 'target/debug/diffkin-desktop'
    with tempfile.TemporaryDirectory(prefix='diffkin-review-') as tmp:
        repo = Path(tmp).resolve()
        config = dict(spec=fixture(repo,args.dependencies,args.rollup),rollup=args.rollup,dependencies=args.dependencies, baseUrl=args.base_url, model=args.model, streamProtocol=args.stream_protocol, serviceId=args.service_id, checkService=args.check_service, readingOnly=args.reading_only)
        output = repo / 'result.json'
        env = dict(os.environ, DIFFKIN_LIVE_REVIEW='1', DIFFKIN_BENCH_CONFIG=json.dumps(config),
                   DIFFKIN_BENCH_OUTPUT=str(output))
        key = b'' if args.service_id else (getpass.getpass('API key: ').encode() if sys.stdin.isatty() else sys.stdin.buffer.read(4097))
        key = key.rstrip(b'\r\n')
        if (not args.service_id and not key) or len(key) > 4096 or any(c < 33 or c > 126 for c in key):
            parser.error('Invalid API key input.')
        with subprocess.Popen([binary], env=env, stdin=subprocess.PIPE,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
            try:
                process.stdin.write(key)
                process.stdin.close()
                del key
                return 0 if observe(process, output) else 1
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(5)
                    except subprocess.TimeoutExpired:
                        process.kill()


if __name__ == '__main__':
    sys.exit(main())
