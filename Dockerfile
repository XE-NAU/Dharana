# The hosted Dharana server: shared spaces that sync live.
# Build from the top folder of the project: docker build -t dharana-server .
FROM python:3.12-slim

# DHARANA_DATA is where a volume is mounted. The host sets PORT itself.
# Two things are left for the person who runs it, and the server says so in its log when it starts:
# DHARANA_INVITE, the code that creating a shared space needs (with none set, nobody can create one), and
# DHARANA_ADDRESS_HEADER, the header in which the host's proxy puts a visitor's address.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DHARANA_DATA=/data \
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
