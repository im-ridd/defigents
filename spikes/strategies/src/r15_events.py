"""Research 15: days of the Fed's scheduled decisions, from its own site. Days only, no prices.
python src/r15_events.py -> output/r15/study/events.json. The inflation release days are missing: the BLS refuses automatic readers."""
import json, re
from concurrent.futures import ThreadPoolExecutor
from r15_fetch import R15, get

FED = 'https://www.federalreserve.gov/monetarypolicy/'
# Statements outside the calendar: nobody could wait for them the day before.
SUDDEN = {'20191011', '20200303', '20200315', '20200323', '20200331', '20200827', '20250822'}

pages = [f'{FED}fomchistorical{y}.htm' for y in range(2011, 2021)] + [f'{FED}fomccalendars.htm']
with ThreadPoolExecutor(4) as pool: html = list(pool.map(lambda u: get(u, timeout=20).decode('utf8', 'ignore'), pages))
days = sorted(d for d in {d for h in html for d in re.findall(r'monetary(20\d{6})a', h)} if '20110101' <= d < '20261223' and d not in SUDDEN)
years = {}
for d in days: years[d[:4]] = years.get(d[:4], 0) + 1
print(len(days), years)
(R15 / 'study' / 'events.json').write_text(json.dumps({'fed': days}))
