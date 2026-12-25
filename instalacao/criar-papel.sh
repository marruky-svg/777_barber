#!/bin/bash
# Corre uma só vez, quando a base de dados é criada. A app liga-se com um papel sem privilégios de administrador.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -v senha="$APP_BD_PASSWORD" --username postgres --dbname postgres <<'SQL'
CREATE ROLE planos LOGIN PASSWORD :'senha' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE planos OWNER planos;
REVOKE CONNECT ON DATABASE planos FROM PUBLIC;
SQL
