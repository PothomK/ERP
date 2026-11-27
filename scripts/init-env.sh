#!/bin/sh
set -eu

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
destination="$project_root/.env"

if [ -e "$destination" ]; then
    printf '%s\n' '.env already exists; existing configuration was preserved.'
    printf '%s\n' 'For the standard demo, use ERP_DEMO_ENABLED=true, ERP_DEMO_DATA_ENABLED=true, and ERP_DEMO_PASSWORD=ErpDemo@2026! in a new database.'
    exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
    printf '%s\n' 'OpenSSL is required to generate database passwords and the JWT secret. Install openssl, then run this script again.' >&2
    exit 1
fi

database_password=$(openssl rand -hex 32)
root_password=$(openssl rand -hex 32)
jwt_secret=$(openssl rand -hex 48)

umask 077
temporary=$(mktemp "$project_root/.env.tmp.XXXXXX")
trap 'rm -f "$temporary"' 0
trap 'exit 1' HUP INT TERM
cat > "$temporary" <<EOF
MYSQL_DATABASE=erp
MYSQL_USER=erp
MYSQL_PASSWORD=$database_password
MYSQL_ROOT_PASSWORD=$root_password
JWT_SECRET=$jwt_secret
ERP_DEMO_ENABLED=true
ERP_DEMO_DATA_ENABLED=true
ERP_DEMO_PASSWORD=ErpDemo@2026!
ERP_WEB_PORT=18080
ERP_API_PORT=18081
ERP_DB_PORT=13306
EOF

# Create the destination atomically without replacing an existing configuration.
if ! ln "$temporary" "$destination"; then
    printf '%s\n' 'Could not create .env; no existing configuration was replaced.' >&2
    exit 1
fi

printf '%s\n' 'Created .env with random database passwords and JWT secret. Standard demo data will be initialized on first startup.'
printf '%s\n' 'Demo usernames: admin, purchase, sales, warehouse, finance. Demo password: ErpDemo@2026!'
printf '%s\n' 'Do not commit .env.'
