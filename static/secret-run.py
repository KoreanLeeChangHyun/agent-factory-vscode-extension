#!/usr/bin/env python3
"""Run one command with secure values the Human registered in the Agent Factory chat.

The extension host runs the command: each value is set only for that command as the
environment variable named by its key, and the output returns with every value redacted.
"""
import json
import os
import socket
import sys

USAGE = "Usage: secret-run.py --secret KEY [--secret KEY ...] -- command [args...]"


def main():
    arguments = sys.argv[1:]
    secrets = []
    while arguments and arguments[0] != "--":
        if arguments[0] != "--secret" or len(arguments) < 2:
            print(USAGE, file=sys.stderr)
            return 2
        secrets.append(arguments[1])
        arguments = arguments[2:]
    command = arguments[1:]
    if not secrets or not command:
        print(USAGE, file=sys.stderr)
        return 2
    path = os.environ.get("AGENT_FACTORY_SECRET_SOCKET")
    token = os.environ.get("AGENT_FACTORY_SECRET_TOKEN")
    if not path or not token:
        print("Agent Factory secure values are unavailable", file=sys.stderr)
        return 2
    environment = {name: value for name, value in os.environ.items()
                   if not name.startswith("AGENT_FACTORY_SECRET_") and name != "AGENT_FACTORY_SUDO_TOKEN"}
    request = {"token": token, "secrets": secrets, "command": command, "cwd": os.getcwd(), "env": environment}
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.connect(path)
        connection.sendall((json.dumps(request) + "\n").encode())
        with connection.makefile("r", encoding="utf-8") as stream:
            result = json.loads(stream.readline())
    if "error" in result:
        print(result["error"], file=sys.stderr)
        return 1
    sys.stdout.write(result.get("stdout", ""))
    sys.stderr.write(result.get("stderr", ""))
    return result.get("exitCode", 1)


if __name__ == "__main__":
    raise SystemExit(main())
