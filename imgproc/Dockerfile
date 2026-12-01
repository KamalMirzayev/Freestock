# Background removal for model photos (rembg, MIT; model isnet-general-use, Apache-2.0).
# Internal only: never publish its port, it can fetch URLs.
FROM python:3.12-slim
RUN pip install --no-cache-dir "rembg[cpu,cli]==2.0.67" \
 && useradd -m app
USER app
RUN rembg d isnet-general-use
EXPOSE 7000
CMD ["rembg", "s", "--host", "0.0.0.0", "--port", "7000", "--threads", "2"]
