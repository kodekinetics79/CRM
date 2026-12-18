# Disposable CI fixture only; not a production storage deployment.
# Build with stdin so no application files, credentials or node_modules enter context.
FROM golang:1.24.9-alpine@sha256:8f8959f38530d159bf71d0b3eb0c547dc61e7959d8225d1599cf762477384923 AS build
ADD --checksum=sha256:8819e3e7817e46b7b3798f8f200ead208562e571563c2e040352378031abe9f2 https://codeload.github.com/minio/minio/tar.gz/07c3a429bfed433e49018cb0f78a52145d4bedeb /tmp/minio.tar.gz
WORKDIR /src
RUN tar -xzf /tmp/minio.tar.gz --strip-components=1 && \
    mkdir -p /out/data /out/tmp && \
    CGO_ENABLED=0 GOTOOLCHAIN=local go build -mod=readonly -trimpath -buildvcs=false -ldflags='-s -w' -o /out/minio . && \
    cp LICENSE /out/LICENSE

FROM scratch
LABEL org.opencontainers.image.source="https://github.com/minio/minio" \
      org.opencontainers.image.revision="07c3a429bfed433e49018cb0f78a52145d4bedeb" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=build /out/ /
ENV MINIO_UPDATE=off MINIO_BROWSER=off
ENTRYPOINT ["/minio"]
CMD ["server", "/data"]
