"""`python -m kyc_officer start`. Waits for calls from the media server."""

from livekit.agents import cli

from .call import server

if __name__ == "__main__":
    cli.run_app(server)
