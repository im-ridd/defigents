"""Agents 12: Bitcoin's daily closes as research 17 read them, for `a12-swings.ts`. python src/a12_closes.py"""
from r17_doubt import *

pd.DataFrame({'day': btc.day, 'close': close}).to_json(HERE / 'btc-closes.json', orient='values')
