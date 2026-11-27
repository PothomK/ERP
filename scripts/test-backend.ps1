#requires -Version 7.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$backendPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'backend'
# Docker Desktop exposes mapped Testcontainers ports through host.docker.internal.
# The socket is required so Testcontainers can create and clean up its isolated MySQL.
docker run --rm `
    --mount "type=bind,source=$backendPath,target=/app" `
    --mount 'type=volume,source=erp-maven-cache,target=/root/.m2' `
    --mount 'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock' `
    --env TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal `
    --workdir /app `
    maven:3.9-eclipse-temurin-17 mvn -B -ntp '-Dapi.version=1.44' test
if ($LASTEXITCODE -ne 0) { throw "Backend integration tests failed (exit $LASTEXITCODE)." }
