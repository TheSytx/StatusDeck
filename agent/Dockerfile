# Ultra-lightweight static Go build for StatusDeck Agent (~6-8 MB image, ~5 MB RAM)
FROM golang:1.23-alpine AS builder

WORKDIR /src
RUN apk add --no-cache ca-certificates

COPY go.mod ./
COPY main.go ./
RUN go mod tidy && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/statusdeck-agent .

FROM scratch
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder /out/statusdeck-agent /statusdeck-agent

ENV GOGC=20
ENV GOMEMLIMIT=16MiB

ENTRYPOINT ["/statusdeck-agent"]
