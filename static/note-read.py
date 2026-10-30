"""Read explicitly shared Agent Factory notes through the running Extension Host."""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    listing = actions.add_parser("list")
    listing.add_argument("--scope", choices=["global", "workspace"], required=True)
    listing.add_argument("--query", default="")
    for action in ["read", "attachment"]:
        command = actions.add_parser(action)
        command.add_argument("--scope", choices=["global", "workspace"], required=True)
        command.add_argument("--id", required=True)
        if action == "attachment":
            command.add_argument("--attachment-id", required=True)
            command.add_argument("--output", required=True)
    args = parser.parse_args()
    endpoint = os.environ.get("AGENT_FACTORY_NOTES_URL", "")
    token = os.environ.get("AGENT_FACTORY_NOTES_TOKEN", "")
    if not endpoint or not token:
        parser.exit(1, "Shared note access is unavailable. Start a new chat turn in Agent Factory.\n")
    params = {"scope": args.scope}
    if args.action == "list":
        params["query"] = args.query
    else:
        params["id"] = args.id
    if args.action == "attachment":
        params["attachmentId"] = args.attachment_id
    request = urllib.request.Request(endpoint + "/" + args.action + "?" + urllib.parse.urlencode(params),
                                     headers={"Authorization": "Bearer " + token})
    # The broker is local to the workspace host, including SSH/WSL. Never use a proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=30) as response:
            data = response.read()
        if args.action == "attachment":
            with Path(args.output).open("xb") as output:
                output.write(data)
            print(json.dumps({"path": str(Path(args.output).absolute()), "bytes": len(data)}))
        else:
            print(data.decode("utf-8"))
    except urllib.error.HTTPError as error:
        parser.exit(1, error.read().decode("utf-8", errors="replace") + "\n")
    except (OSError, ValueError) as error:
        parser.exit(1, "Shared note read failed: " + str(error) + "\n")


if __name__ == "__main__":
    main()
