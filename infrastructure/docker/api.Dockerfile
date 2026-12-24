# syntax=docker/dockerfile:1
#
# TECHVERSE API image. Build from the repository root:
#
#   docker build -f infrastructure/docker/api.Dockerfile -t techverse-api .
#
# The default command applies pending migrations, then serves on :8088.
# Run "api migrate up|down|status" or "api serve" to override it.

FROM golang:1.25 AS build
ENV GOTOOLCHAIN=local CGO_ENABLED=0 GOOS=linux
WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY apps/api ./apps/api
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -ldflags="-s -w" -o /out/api ./apps/api/cmd/api

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/api /api
USER nonroot:nonroot
EXPOSE 8088
ENV API_ADDR=:8088
ENTRYPOINT ["/api"]
CMD ["serve", "-migrate"]
