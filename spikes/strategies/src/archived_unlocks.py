"""The token unlock schedules as they were public at the time, from the copies kept by the Internet Archive.

`python -I src/archived_unlocks.py <folder for the raw copies>` writes output/context/unlocks-archive.json. A copy that
is already in the folder is not asked again; the archive refuses who asks too fast, so there is a pause between them.
"""
import datetime
import json
import os
import re
import sys
import time
import urllib.request

FOLDER = sys.argv[1]
TARGET = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'output', 'context', 'unlocks-archive.json')
API = 'https://api.llama.fi/emissions'
PAGE = 'https://defillama.com/unlocks'
COPIES = [(stamp, API) for stamp in ('20240821235542', '20241223004238')] + [(stamp, PAGE) for stamp in (
    '20230331190630 20230406055432 20230502100019 20230607055237 20230922214836 20231027022716 20231128132212 '
    '20240104231805 20240224225401 20240311201155 20240525173338 20240803014452 20241010024312 20241113123046 '
    '20241209151217 20250113070021 20250211160737 20250404222846 20250526111812 20250604164435 20250725054331 20251112204818 '
    '20251219234256 20260221071738 20260505205516 20260603110521 20260706020313 20260803005408 20260902041931 '
    '20261001054039 20261101020924 20261201034244').split()]


def text_of(stamp, url):
    path = os.path.join(FOLDER, ('em-' if url == API else 'un-') + stamp[:8] + ('.json' if url == API else '.html'))
    if not os.path.exists(path):
        request = urllib.request.Request(f'https://web.archive.org/web/{stamp}id_/{url}', headers={'User-Agent': 'Mozilla/5.0'})
        try:
            with urllib.request.urlopen(request, timeout=120) as answer:
                body = answer.read()
        except OSError as error:
            print(stamp, 'not available:', error)
            return None
        with open(path, 'wb') as out:
            out.write(body)
        time.sleep(5)
    with open(path, encoding='utf8', errors='replace') as file:
        return file.read()


def plans_in(text, url):
    """The list of the schedules; of a page cut at one megabyte, the ones before the cut."""
    if url == API:
        return json.loads(text)
    text = text[text.index('>', text.index('id="__NEXT_DATA__"')) + 1:]
    end = text.find('</script>')
    if end >= 0:
        return json.loads(text[:end])['props']['pageProps'].get('data')
    text = text[text.index('"data":[') + len('"data":['):]
    out, reader = [], json.JSONDecoder()
    while True:
        try:
            item, length = reader.raw_decode(text)
        except ValueError:
            return out
        out.append(item)
        text = text[length:].lstrip(', ')


def cliffs_of(plan):
    """Unlocks at a single date: [time, tokens, who gets them (None in the older copies)]."""
    out = []
    for event in plan.get('events') or []:
        tokens = event.get('noOfTokens') or []
        tokens = [x for x in (tokens if isinstance(tokens, list) else [tokens]) if x is not None]
        kind = event.get('unlockType')
        if tokens and event.get('timestamp') is not None and (kind == 'cliff' or (kind is None and len(tokens) == 1)):
            out.append([int(event['timestamp']) * 1000, sum(tokens), event.get('category')])
    return out


copies, symbols = [], {}
for stamp, url in sorted(COPIES):
    text = text_of(stamp, url)
    if text is None:
        continue
    plans = []
    for plan in plans_in(text, url) or []:
        gecko, symbol = plan.get('gecko_id'), plan.get('tSymbol')
        if gecko and symbol:
            symbols[gecko] = symbol
        plans.append({'name': plan.get('name'), 'gecko': gecko, 'symbol': symbol, 'circ': plan.get('circSupply'), 'cliffs': cliffs_of(plan)})
    date = f'{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}'
    now = datetime.datetime.fromisoformat(date).replace(tzinfo=datetime.timezone.utc).timestamp() * 1000
    # From May 2025 the page shows only the next 30 days.
    beyond = sum(1 for plan in plans for cliff in plan['cliffs'] if cliff[0] > now + 40 * 86_400_000)
    copies.append({'date': date, 'far': beyond > 100, 'plans': plans})
    print(date, len(plans), 'schedules,', beyond, 'unlocks more than 40 days ahead')
for copy in copies:
    for plan in copy['plans']:
        plan['symbol'] = plan['symbol'] or symbols.get(plan['gecko'])
with open(TARGET, 'w', encoding='utf8') as out:
    json.dump(copies, out)
