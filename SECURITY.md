# Security

Please report a vulnerability through
[private vulnerability reporting](https://github.com/niranjankagri/self-healing-locator-benchmark/security/advisories/new),
not in a public issue. You get an answer within a week.

Only the latest version on `main` is supported.

The benchmark runs local pages with invented data. The password in the Toolbox shop fixtures and the database
password in `infrastructure/docker-compose.yml` belong to throwaway local containers. The servers listen on the
loopback address only; do not expose them.
