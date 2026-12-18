#!/usr/bin/env python3
"""Replace licensed framework text synced from CheckID with the project's own titles.

Upstream CheckID ships some licensed text verbatim: CIS Microsoft 365 Foundations
Benchmark recommendation titles (and check names copied from them), AICPA Trust
Services Criteria / COSO headings, CIS Controls group names and PCI DSS requirement
titles. M365-Assess is a public MIT module, so after every sync this script rewrites
that text from controls/licensed-text-overlay.json, which holds short titles written
for this project, keyed by control ID. IDs and mappings are never changed.

What it does:
  registry.json
    - frameworks.cis-m365-*.title   -> overlay title for that benchmark version and
                                       controlId (v6, v7, ...)
    - frameworks.cis-m365-*.<dropFields> (e.g. defaultValue) -> removed
    - check name                    -> overlay title when the upstream name is a copy
                                       (or near copy) of a CIS recommendation title,
                                       or an explicit checkNames override
    - frameworks.soc2.title         -> rebuilt from overlay criterion titles
    - thirdPartyNotices             -> overlay registryNotices (top level)
  frameworks/*.json
    - JSON merge patch from overlay frameworkFiles (titles, attribution)

SCF text (the per-check 'scf' block) is never touched: SCF is CC BY-ND 4.0, which
forbids distributing modified text, so it is shipped unmodified with attribution.

A control ID with no overlay title gets a 'title pending paraphrase' placeholder and
a warning; tests/controls/licensed-text.Tests.ps1 fails until someone adds a title.
Verbatim text is therefore never committed, even when upstream adds new checks.

Usage:
  python3 scripts/Apply-LicensedTextOverlay.py [--controls DIR] [--check]

  --check  exit 1 if any file would change (used by tests to prove idempotence)
Exit code 0 on success. Pending titles are reported but do not fail the run, so the
sync workflow still opens its PR; CI then fails on the guard test.
"""

import argparse
import copy
import difflib
import json
import os
import re
import sys

PENDING_MARKER = 'title pending paraphrase'


def load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def dump_json(obj):
    return json.dumps(obj, indent=2, ensure_ascii=False) + '\n'


def read_text(path):
    with open(path, encoding='utf-8') as f:
        return f.read().replace('\r\n', '\n')


def merge_patch(target, patch):
    """RFC 7386 JSON merge patch: dicts merge, null deletes, anything else replaces."""
    if not isinstance(patch, dict):
        return copy.deepcopy(patch)
    if not isinstance(target, dict):
        target = {}
    result = dict(target)
    for key, value in patch.items():
        if value is None:
            result.pop(key, None)
        else:
            result[key] = merge_patch(result.get(key), value)
    return result


def norm(text):
    return re.sub(r'\s+', ' ', (text or '').strip().lower())


def similarity(a, b):
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio()


def is_criterion_id(control_id):
    return '-POF' not in control_id.upper()


def apply_registry(registry, overlay, warnings, changes, add_notices=True):
    cis_cfg = overlay['cisM365']
    cis_pattern = re.compile(cis_cfg.get('frameworkKeyPattern', '^cis-m365-'))
    cis_versions = cis_cfg.get('frameworks', {})
    drop_fields = cis_cfg.get('dropFields', [])
    threshold = float(cis_cfg.get('nameSimilarityThreshold', 0.8))
    soc2_cfg = overlay['soc2']
    soc2_key = soc2_cfg['frameworkKey']
    soc2_titles = soc2_cfg['titles']
    name_overrides = overlay.get('checkNames', {})

    def cis_title_for(fw_key, control_id):
        titles = cis_versions.get(fw_key, {})
        if control_id in titles:
            return titles[control_id]
        warnings.add(f'{fw_key} {control_id}: no title in licensed-text-overlay.json')
        return f'{fw_key} {control_id} ({PENDING_MARKER})'

    def cis_blocks(frameworks):
        for fw_key, block in frameworks.items():
            if cis_pattern.search(fw_key) and isinstance(block, dict):
                yield fw_key, block

    # Titles still as shipped by upstream (not yet our own), used to spot check names
    # copied from a CIS recommendation title, for every CIS M365 version present.
    # Titles that already match the overlay are skipped, so a second run cannot
    # rename a check whose own name merely resembles one of our titles (idempotent).
    upstream_titles = {}
    for check in registry.get('checks', []):
        for fw_key, block in cis_blocks(check.get('frameworks') or {}):
            control_id = block.get('controlId')
            if block.get('title') and control_id:
                if block['title'] != cis_versions.get(fw_key, {}).get(control_id):
                    upstream_titles.setdefault((fw_key, control_id), block['title'])
    own_titles = {t for titles in cis_versions.values() for t in titles.values()}

    for check in registry.get('checks', []):
        check_id = check.get('checkId', '?')
        frameworks = check.get('frameworks') or {}

        # Check name
        name = check.get('name')
        new_name = name
        if check_id in name_overrides:
            new_name = name_overrides[check_id]
        elif name and upstream_titles and name not in own_titles:
            own = {(k, b.get('controlId')) for k, b in cis_blocks(frameworks)}
            best_key, best_score = None, 0.0
            for key, title in upstream_titles.items():
                score = similarity(name, title)
                if key in own:
                    score += 1e-6  # prefer the check's own recommendation on ties
                if score > best_score:
                    best_key, best_score = key, score
            if best_key is not None and best_score >= threshold:
                new_name = cis_title_for(*best_key)
        if new_name != name:
            check['name'] = new_name
            changes.append(f'{check_id}: name')

        # CIS M365 blocks (every benchmark version present)
        for fw_key, cis_block in cis_blocks(frameworks):
            if cis_block.get('title') is not None and cis_block.get('controlId'):
                new_title = cis_title_for(fw_key, cis_block['controlId'])
                if cis_block['title'] != new_title:
                    cis_block['title'] = new_title
                    changes.append(f'{check_id}: {fw_key}.title')
            for field in drop_fields:
                if field in cis_block:
                    del cis_block[field]
                    changes.append(f'{check_id}: {fw_key}.{field} removed')

        # SOC 2 block
        soc2_block = frameworks.get(soc2_key)
        if isinstance(soc2_block, dict) and soc2_block.get('title') is not None:
            parts = []
            for control_id in str(soc2_block.get('controlId', '')).split(';'):
                control_id = control_id.strip()
                if not control_id or not is_criterion_id(control_id):
                    continue
                if control_id in soc2_titles:
                    title = soc2_titles[control_id]
                else:
                    warnings.add(f'SOC 2 {control_id}: no title in licensed-text-overlay.json')
                    title = f'SOC 2 {control_id} ({PENDING_MARKER})'
                if title not in parts:
                    parts.append(title)
            new_title = '; '.join(parts)
            if soc2_block['title'] != new_title:
                soc2_block['title'] = new_title
                changes.append(f'{check_id}: {soc2_key}.title')

    # Top-level notices: keep them before 'checks' so they are easy to find.
    notices = overlay.get('registryNotices') if add_notices else None
    if notices and registry.get('thirdPartyNotices') != notices:
        ordered = {}
        for key, value in registry.items():
            if key == 'checks':
                ordered['thirdPartyNotices'] = notices
            if key != 'thirdPartyNotices':
                ordered[key] = value
        if 'thirdPartyNotices' not in ordered:
            ordered['thirdPartyNotices'] = notices
        registry.clear()
        registry.update(ordered)
        changes.append('registry: thirdPartyNotices')
    return registry


def main():
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--controls', default=os.path.join(repo_root, 'src', 'M365-Assess', 'controls'),
                        help='controls/ directory (default: the module controls/ folder)')
    parser.add_argument('--overlay', default=None,
                        help='overlay file (default: <controls>/licensed-text-overlay.json)')
    parser.add_argument('--check', action='store_true',
                        help='report files that would change and exit 1 if any; write nothing')
    args = parser.parse_args()

    controls = args.controls
    overlay = load_json(args.overlay or os.path.join(controls, 'licensed-text-overlay.json'))
    warnings = set()
    pending_writes = {}

    # registry.json
    registry_path = os.path.join(controls, 'registry.json')
    original = read_text(registry_path)
    changes = []
    registry = apply_registry(json.loads(original), overlay, warnings, changes)
    updated = dump_json(registry)
    if updated != original:
        pending_writes[registry_path] = updated
    print(f'registry.json: {len(changes)} field change(s)')

    # local-extensions.json is merged into registry.json by the sync; keep it clean too
    # so a future merge cannot bring licensed text back.
    ext_path = os.path.join(controls, 'local-extensions.json')
    if os.path.exists(ext_path):
        original = read_text(ext_path)
        ext_changes = []
        wrapper = {'checks': json.loads(original)}
        apply_registry(wrapper, overlay, warnings, ext_changes, add_notices=False)
        updated = dump_json(wrapper['checks'])
        if updated != original:
            pending_writes[ext_path] = updated
        print(f'local-extensions.json: {len(ext_changes)} field change(s)')

    # framework files
    for file_name, patch in sorted(overlay.get('frameworkFiles', {}).items()):
        path = os.path.join(controls, 'frameworks', file_name)
        if not os.path.exists(path):
            warnings.add(f'frameworks/{file_name}: file not found; overlay patch skipped')
            continue
        original = read_text(path)
        data = json.loads(original)
        patched = merge_patch(data, patch)
        if patched != data:
            updated = dump_json(patched)
            pending_writes[path] = updated
            print(f'frameworks/{file_name}: patched')

    for message in sorted(warnings):
        print(f'::warning::{message}')

    if args.check:
        for path in sorted(pending_writes):
            print(f'WOULD CHANGE: {os.path.relpath(path, controls)}')
        return 1 if pending_writes else 0

    for path, text in pending_writes.items():
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
    print(f'{len(pending_writes)} file(s) written')
    return 0


if __name__ == '__main__':
    sys.exit(main())
