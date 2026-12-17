# Reference values of the indicator tests (Agents 4-2): TA-Lib in a throwaway image, never in CI.
FROM python:3.12-slim
RUN pip install --no-cache-dir numpy==2.5.5 TA-Lib==0.8.4
COPY fetch_candles.py generate.py /tool/
WORKDIR /tool
