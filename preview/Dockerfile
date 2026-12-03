FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 libreoffice-writer libreoffice-impress libreoffice-calc poppler-utils fonts-noto-cjk fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0750 -o 1000 -g 1000 /ipc/relay-preview
COPY worker.py /opt/preview/worker.py
ENV RELAY_PREVIEW_SOCKET=/ipc/relay-preview/worker.sock
USER 1000:1000
CMD ["/usr/bin/python3", "/opt/preview/worker.py"]
