"""python -m engine.api: serve the API on http://127.0.0.1:8600 (loopback only; LEDGER_API_PORT moves the port)."""
import uvicorn

from engine import config

if __name__ == "__main__":
    # Node's http agent (the web app's proxy) keeps idle connections for 5 s, uvicorn's default. With equal timeouts a
    # request can land on a socket that is just closing, so the server waits longer.
    uvicorn.run("engine.api.app:app", host=config.API_HOST, port=config.API_PORT, server_header=False,
                timeout_keep_alive=75)
