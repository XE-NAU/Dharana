# The hosted Dharana server: shared spaces that sync live.
# Build from the top folder of the project: docker build -t dharana-server .
FROM python:3.12-slim

# DHARANA_DATA is where a volume is mounted. DHARANA_PROXY=1 says the server sits behind the host's proxy,
# so a visitor's address is read from the header the proxy adds. The host sets PORT itself.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DHARANA_DATA=/data \
    DHARANA_PROXY=1 \
    PORT=8080

WORKDIR /app
COPY requirements-server.txt .
RUN pip install --no-cache-dir -r requirements-server.txt

COPY server_main.py .
COPY dharana ./dharana
COPY static ./static
COPY assets/dharana.ico ./assets/dharana.ico

# The server runs as an ordinary user. If the host starts it as root, because its volume belongs to root,
# server_main.py hands /data to this user and then carries on as this user.
RUN useradd --create-home --uid 1000 dharana \
    && mkdir /data \
    && chown dharana:dharana /data
USER dharana

EXPOSE 8080
CMD ["python", "server_main.py"]
