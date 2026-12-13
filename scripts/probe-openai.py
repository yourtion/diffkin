"""Optional OpenAI SDK comparison using synthetic input. Reads a key from stdin."""

import argparse
import getpass
import json
import sys
import time
from urllib.parse import urlsplit

import openai


def probe(client, model, protocol, effort, stream, index):
    prefix = ''.join(f'file{i}.ts: export const value{i} = {i};\n' for i in range(240))
    prompt = prefix + f'只输出 value{index} 的十进制值。'
    args = dict(model=model, stream=stream)
    chat = protocol == 'chat'
    if chat:
        create = client.chat.completions.create
        args.update(messages=[dict(role='user', content=prompt)])
        if effort:
            args.update(reasoning_effort=effort)
        if stream:
            args.update(stream_options=dict(include_usage=True))
    else:
        create = client.responses.create
        args.update(input=prompt, store=False)
        if effort:
            args.update(reasoning=dict(effort=effort))

    row = dict(protocol=protocol, effort=effort, stream=stream, index=index, ok=False)
    start = time.monotonic()
    answer = ''
    usage = None
    completed = False
    try:
        result = create(**args)
        if stream:
            for event in result:
                delta = ''
                if chat:
                    usage = event.usage or usage
                    if event.choices:
                        delta = event.choices[0].delta.content or ''
                        completed |= event.choices[0].finish_reason == 'stop'
                elif event.type == 'response.output_text.delta':
                    delta = event.delta
                elif event.type == 'response.completed':
                    usage = event.response.usage
                    completed = True
                if delta and not answer:
                    row['first_text_s'] = round(time.monotonic() - start, 2)
                answer += delta
        else:
            usage = result.usage
            if chat:
                answer = result.choices[0].message.content or ''
                completed = result.choices[0].finish_reason == 'stop'
            else:
                answer = result.output_text
                completed = result.status == 'completed'
        row['ok'] = completed and answer.strip() == str(index)
        if usage:
            field = 'prompt_tokens' if chat else 'input_tokens'
            output = 'completion_tokens_details' if chat else 'output_tokens_details'
            row['input'] = getattr(usage, field, None)
            row['cached'] = getattr(getattr(usage, field + '_details', None), 'cached_tokens', None)
            row['reasoning'] = getattr(getattr(usage, output, None), 'reasoning_tokens', None)
    except openai.OpenAIError as error:
        row.update(error=type(error).__name__, status=getattr(error, 'status_code', None))
    row['total_s'] = round(time.monotonic() - start, 2)
    print(json.dumps(row), flush=True)
    return row['ok']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_url')
    parser.add_argument('model')
    parser.add_argument('--protocol', choices=['chat', 'responses', 'both'], default='both')
    args = parser.parse_args()
    url = urlsplit(args.base_url)
    if url.scheme != 'https' or not url.hostname or url.username is not None or url.query or url.fragment:
        parser.error('Use an HTTPS base URL without credentials.')
    key = getpass.getpass() if sys.stdin.isatty() else sys.stdin.readline().strip()
    if not key:
        parser.error('Missing key')
    print('openai', openai.__version__, flush=True)
    ok = True
    with openai.OpenAI(base_url=args.base_url, api_key=key, max_retries=0, timeout=90) as client:
        for protocol in ['chat', 'responses']:
            if args.protocol not in ('both', protocol):
                continue
            for effort, stream, index in [
                (None, False, 42), (None, True, 42), ('low', True, 42),
                ('low', True, 43), ('medium', True, 42), ('high', True, 42),
            ]:
                ok &= probe(client, args.model, protocol, effort, stream, index)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
