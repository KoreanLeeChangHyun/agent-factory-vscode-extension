"""Read local provider accounting only; never modify conversations or emit their content."""
import datetime
import json
import pathlib
import sqlite3
import sys

MAX_COUNT = 9007199254740991


def count(value):
    return type(value) is int and 0 <= value <= MAX_COUNT


def day(value):
    try:
        at = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
        if at.tzinfo is None:
            return None
        return at.astimezone(datetime.timezone.utc).date().isoformat()
    except (ValueError, TypeError, AttributeError):
        return None


def fields(blob):
    """Decode only protobuf wire values, without interpreting any conversation text."""
    result, pos = {}, 0

    def varint():
        nonlocal pos
        value = 0
        for shift in range(0, 70, 7):
            if pos >= len(blob):
                raise ValueError('truncated protobuf')
            byte = blob[pos]
            pos += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return value
        raise ValueError('invalid protobuf integer')

    while pos < len(blob):
        key = varint()
        number, wire = key >> 3, key & 7
        if not number:
            raise ValueError('invalid protobuf field')
        if wire == 0:
            value = varint()
        elif wire in (1, 2, 5):
            length = varint() if wire == 2 else 8 if wire == 1 else 4
            if pos + length > len(blob):
                raise ValueError('truncated protobuf value')
            value = blob[pos:pos + length]
            pos += length
        else:
            raise ValueError('unsupported protobuf wire')
        result.setdefault(number, []).append(value)
    return result


def one(value, key, default=None):
    return value.get(key, [default])[-1]


def nested(value, key):
    raw = one(value, key)
    return fields(raw) if isinstance(raw, bytes) else {}


def proto_day(value):
    seconds = one(value, 1)
    if not count(seconds):
        return None
    try:
        return datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc).date().isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def claude_records(roots):
    partial, records = False, {}
    for root in roots:
        paths = root.rglob('*.jsonl') if root.is_dir() else [root] if root.is_file() else []
        for path in paths:
            if path.is_symlink():
                continue
            try:
                with path.open(encoding='utf-8') as stream:
                    for line in stream:
                        try:
                            event = json.loads(line)
                        except ValueError:
                            partial = True
                            continue
                        if not isinstance(event, dict) or event.get('type') != 'assistant':
                            continue
                        message = event.get('message')
                        usage = message.get('usage') if isinstance(message, dict) else None
                        if not isinstance(usage, dict):
                            continue
                        values = [usage.get(k) for k in ('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens')]
                        date = day(event.get('timestamp'))
                        identity = message.get('id') or event.get('requestId') or event.get('uuid')
                        if not date or not isinstance(identity, str) or not all(count(v) for v in values) or not count(sum(values)):
                            partial = True
                            continue
                        old = records.get(identity)
                        # Streaming chunks and resumed transcripts repeat the same inference.
                        if old:
                            values = [max(a, b) for a, b in zip(old[1], values)]
                            date = min(date, old[0])
                        records[identity] = (date, values)
            except (OSError, UnicodeError):
                partial = True
    return records, partial


def antigravity_records(roots):
    records, aliases, partial = {}, {}, False
    for root in roots:
        paths = root.glob('*.db') if root.is_dir() else [root] if root.is_file() else []
        for path in paths:
            if path.is_symlink():
                continue
            try:
                connection = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=2)
                try:
                    connection.execute('PRAGMA query_only=ON')
                    connection.execute('BEGIN')
                    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                    observations = []
                    if 'steps' in tables:
                        columns = {row[1] for row in connection.execute('PRAGMA table_info(steps)')}
                        if 'metadata' in columns:
                            for idx, blob in connection.execute('SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx'):
                                try:
                                    meta = fields(blob)
                                    date = proto_day(nested(meta, 8)) or proto_day(nested(meta, 1))
                                    observations.append((nested(meta, 9), date, f'{path.stem}/step/{idx}'))
                                    for retry, raw in enumerate(meta.get(28, [])):
                                        observations.append((nested(fields(raw), 2), date, f'{path.stem}/step/{idx}/retry/{retry}'))
                                except (ValueError, TypeError):
                                    partial = True
                    if 'gen_metadata' in tables:
                        for idx, blob in connection.execute('SELECT idx, data FROM gen_metadata ORDER BY idx'):
                            try:
                                meta = nested(fields(blob), 1)
                                date = proto_day(nested(nested(meta, 9), 4))
                                observations.append((nested(meta, 4), date, f'{path.stem}/gen/{idx}'))
                                for retry, raw in enumerate(meta.get(17, [])):
                                    observations.append((nested(fields(raw), 2), date, f'{path.stem}/gen/{idx}/retry/{retry}'))
                            except (ValueError, TypeError):
                                partial = True
                    for usage, date, fallback in observations:
                        if not usage:
                            continue
                        # Generator accounting stores fresh input, cache write/read and total
                        # output separately. Thinking is a subset of output, never added again.
                        values = [one(usage, k, 0) for k in (2, 4, 5)]
                        output = max(one(usage, 3, 0), one(usage, 9, 0) + one(usage, 10, 0))
                        values.append(output)
                        keys = [one(usage, k).hex() for k in (11, 12, 7) if isinstance(one(usage, k), bytes) and one(usage, k)] or [fallback]
                        if not all(count(v) for v in values) or not count(sum(values)):
                            partial = True
                            continue
                        if not any(values):
                            # Empty generation placeholders carry no token observation.
                            continue
                        matches = {aliases[key] for key in keys if key in aliases}
                        identity = min(matches) if matches else keys[0]
                        for key in matches:
                            old = records[key]
                            values = [max(a, b) for a, b in zip(old[1], values)]
                            date = min(date, old[0]) if date and old[0] else date or old[0]
                            if key != identity:
                                del records[key]
                        if len(matches) > 1:
                            aliases = {key: identity if target in matches else target for key, target in aliases.items()}
                        for key in keys:
                            aliases[key] = identity
                        records[identity] = (date, values)
                finally:
                    connection.close()
            except (OSError, sqlite3.Error, ValueError, TypeError):
                partial = True
    # A generation may also appear in steps; its shared response identity supplies
    # the step's timestamp. Undated records stay unknown rather than using file mtime.
    return records, partial


def history(provider, roots):
    records, partial = claude_records(roots) if provider == 'claude' else antigravity_records(roots)
    daily = {}
    for date, values in records.values():
        if not date:
            partial = True
            continue
        total = sum(values)
        if not count(total + daily.get(date, 0)):
            partial = True
            continue
        daily[date] = daily.get(date, 0) + total
    return {'scope': 'local', 'partial': partial, 'daily': [{'date': date, 'tokens': total} for date, total in sorted(daily.items())]}


if __name__ == '__main__':
    if sys.argv[1] not in ('claude', 'antigravity'):
        raise ValueError('unknown provider')
    print(json.dumps(history(sys.argv[1], [pathlib.Path(p) for p in sys.argv[2:]])))
