#!/usr/bin/env python3
"""Checks exported CASE files against the official JSON schema of CASE v1.1 (1EdTech), read from its website.

    python scripts/check_case_schema.py file.json [more.json]

Needs: pip install jsonschema
"""
import json
import sys
import urllib.request

from jsonschema import Draft201909Validator, FormatChecker

SCHEMA = 'https://purl.imsglobal.org/spec/case/v1p1/schema/json/case_v1p1_cfpackage-jsonschema1.json'


def main(files):
    with urllib.request.urlopen(SCHEMA, timeout=30) as answer:
        checker = Draft201909Validator(json.load(answer), format_checker=FormatChecker())
    failed = False
    for name in files:
        with open(name, encoding='utf-8') as f:
            package = json.load(f)
        errors = list(checker.iter_errors(package))
        known = {i['identifier'] for i in package.get('CFItems', [])} | {package['CFDocument']['identifier']}
        loose = [a for a in package.get('CFAssociations', []) if a['originNodeURI']['identifier'] not in known]
        ids = [x['identifier'] for k in ('CFItems', 'CFAssociations') for x in package.get(k, [])]
        print(f"{name}: {len(package.get('CFItems', []))} items, {len(package.get('CFAssociations', []))} links, "
              f"{len(errors)} schema errors, {len(loose)} links without a start, {len(ids) - len(set(ids))} repeated identifiers")
        for e in errors[:5]:
            print('   ', '/'.join(map(str, e.path)), e.message[:160])
        failed = failed or bool(errors or loose or len(ids) != len(set(ids)))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
