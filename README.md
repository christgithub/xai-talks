# xai-talks

## Node.js server

The Node.js implementation is `http/server.js`. It uses the same
SQL and secret files as the Python server and requires Node.js 18 or later:

```sh
cd api
npm ci
npm start
```

Set `MYSQL_HOST` and `MYSQL_PORT` for the network from which Node is running
(for example, `localhost` and `3307` when connecting to the published Compose
port). The Node and Python implementations use different session cookie
formats, so users must log in again when switching servers. Docker Compose
builds and runs the Node.js implementation. From the project root, rebuild
and start it with:

```sh
docker compose up -d --build api
```

Prediction values are displayed to two decimal places. SHAP charts are
generated when the prediction loader runs, so rerun `make docker-run` to
update existing chart images after changing chart formatting.

## Session secret

The API reads its session-signing key from `api/secrets/api_session_secret`.
The API's asset allowlist blocks access to this directory. If another web server
serves the `api` directory directly, configure it to deny all access to
`secrets`; do not rely on the API's routes to protect files served by that server.
The included `.htaccess` is only effective with Apache when overrides are enabled.
Docker Compose mounts the file at `/run/secrets/api_session_secret`; it is not
included in the Docker image. Create it from the project root before starting
the API, if it does not already exist:

```sh
mkdir -p api/secrets
chmod 700 api/secrets
umask 077
python3 -c "import os, secrets; fd = os.open('api/secrets/api_session_secret', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600); os.write(fd, (secrets.token_hex(32) + '\n').encode()); os.close(fd)"
```

Keep the file private and never commit or publish it. For another deployment,
set `API_SESSION_SECRET_FILE` to a protected file path, or inject the secret
directly through `API_SESSION_SECRET`. The environment variable takes
precedence. The API fails to start if the secret is missing or empty. Changing
the secret invalidates existing sessions.

## Database credentials

The API reads the MySQL host, database name, username and password from
`api/secrets/mysql_host`, `api/secrets/mysql_database`, `api/secrets/mysql_user` and
`api/secrets/mysql_password`. These files are excluded from Git and Docker build
images. Create them with the existing database name, username and password, using
owner-only permissions:

```sh
mkdir -p api/secrets
chmod 700 api/secrets
umask 077
read -r -p "MySQL host: " db_host
printf '%s' "$db_host" > api/secrets/mysql_host
read -r -p "MySQL database name: " db_name
printf '%s' "$db_name" > api/secrets/mysql_database
read -r -p "MySQL username: " db_user
printf '%s' "$db_user" > api/secrets/mysql_user
read -r -s -p "MySQL password: " db_password; echo
printf '%s' "$db_password" > api/secrets/mysql_password
unset db_host db_name db_user db_password
```

Docker Compose mounts these files as secrets, including the database name and
password for MySQL initialization. For an existing MySQL data volume, the
files must match the existing database and account; changing the files does not
rename the database or change the account. If using a different username with a new volume, also
update `MYSQL_USER` in the MySQL service. The API supports alternative paths
through `MYSQL_HOST_FILE`, `MYSQL_DATABASE_FILE`, `MYSQL_USER_FILE` and
`MYSQL_PASSWORD_FILE`; missing or empty files
cause database connections to fail. As with the session key, configure any
web server serving `api` directly to deny access to `secrets`.
The prediction loader reads the same files, and `make docker-run` mounts them
read-only into its container, except for the host: `make docker-run` uses
`MYSQL_HOST=host.docker.internal` to reach MySQL through the host's published
port, while Compose's API uses the `mysql` service hostname. `MYSQL_HOST`
overrides the host file wherever it is set. For the default Compose API setup,
put `mysql` in `mysql_host`.
When running `mysql/init.sql` or `mysql/add_users.sql` manually, select the
database named in `mysql_database` before executing the script.

## API SQL queries

The API loads its named, parameterized queries from `http/queries.sql` at
startup. Preserve the `-- name:` markers when editing the file and restart the
API to apply changes. The API does not serve this directory; any other web server
serving `api` directly must also deny access to `http`. The included
`http/.htaccess` applies only to Apache with overrides enabled.
