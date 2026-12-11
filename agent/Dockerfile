# Ultra-lightweight static Go build for StatusDeck Agent (~9 MB image, ~5 MB RAM)
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS builder

ARG TARGETOS=linux
ARG TARGETARCH=amd64

WORKDIR /src
RUN apk add --no-cache ca-certificates

COPY go.mod ./
COPY main.go ./
RUN go mod tidy && CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/statusdeck-agent .

FROM scratch
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder /out/statusdeck-agent /statusdeck-agent

ENV GOGC=20
ENV GOMEMLIMIT=16MiB

ENTRYPOINT ["/statusdeck-agent"]
