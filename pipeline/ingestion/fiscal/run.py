"""Schema-validated CSV/PDF conversion, private storage and bounded summaries."""
from __future__ import annotations

import argparse
import atexit
import gzip
from copy import deepcopy
import json
from pathlib import Path

from ingestion.fiscal import manifest, tables, verify
from ingestion.fiscal.convert import convert, recheck_store_path
from ingestion.fiscal.storage import cleanup, fetch_ocr, original_files, save_ocr, write_ocr
from ingestion.lib import digit_recheck, heavy_lock, poppler
from ingestion.paths import BUILD


def originals(path: Path, output: Path, *, remote: bool = False) -> dict:
    files = original_files(manifest.read(path), remote=remote)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x') as stream:
        json.dump(files, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
    return {'originals': len(files), 'inputs': str(output)}


def pinned_observation(document: dict, item: dict) -> dict | None:
    try:
        return json.loads(gzip.decompress(fetch_ocr(document, item).read_bytes()))
    except (ValueError, FileNotFoundError):
        return None


def acquire_ocr(path: Path, local_files: dict[str, str], *, verify_only: bool = False,
                ids: list[str] | None = None) -> dict:
    from ingestion.lib.scan_ocr import acquire
    document = manifest.read(path)
    declared = manifest.ocr_inputs(document)
    chosen = set(ids) if ids is not None else {item['id'] for _, item in declared}
    if not chosen or not chosen <= {item['id'] for _, item in declared}:
        raise ValueError('Unknown or empty OCR input selection')
    result = deepcopy(document)
    report = {}
    for conversion, item in manifest.ocr_inputs(result):
        if item['id'] not in chosen:
            continue
        source = Path(local_files[item['origin_sha256']])
        if manifest.sha_file(source) != item['origin_sha256']:
            raise ValueError('Supplied original differs from the selected byte identity')
        data, run = acquire(source, item['request'], pinned_observation(result, item))
        sha = run['observation_sha256']
        status = 'unchanged' if item.get('sha256') == sha else ('new' if 'sha256' not in item else 'changed')
        report[item['id']] = {'status': status, 'sha256': sha, 'bytes': len(data)}
        if verify_only:
            continue
        write_ocr(result, item, data, run)
        item['sha256'], item['bytes'] = sha, len(data)
    if not verify_only and result != document:
        manifest.write(path, result)
    return {'verified' if verify_only else 'pinned': report}






def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('schema')
    origin = sub.add_parser('originals', help='Restore selected originals and write a local input-path map')
    origin.add_argument('--manifest', type=Path, required=True)
    origin.add_argument('--output', type=Path, required=True)
    origin.add_argument('--remote', action='store_true')
    check = sub.add_parser('check')
    check.add_argument('--manifest', type=Path)
    run = sub.add_parser('convert')
    run.add_argument('--manifest', type=Path, required=True)
    run.add_argument('--inputs', type=Path, required=True, help='JSON: original SHA-256 to local file path')
    run.add_argument('--output', type=Path, required=True)
    run.add_argument('--remote', action='store_true', help='Restore missing OCR observations from R2 (read only)')
    run.add_argument('--conversion', action='append', help='Convert only these conversion IDs; writes the candidate only and does not keep it for the build')
    check_sums = sub.add_parser('verify', help='Hierarchy sum checks of the converted or candidate PDF tables; details go to files')
    check_sums.add_argument('--manifest', type=Path, action='append', help='Manifest(s) whose converted tables are read; default: all')
    check_sums.add_argument('--candidate', type=Path, help='Candidate directory from convert (uses its manifest.json)')
    check_sums.add_argument('--output', type=Path, help='Detail directory (default: .build/ingestion-verify)')
    check_sums.add_argument('--remote', action='store_true', help='Restore missing converted tables from R2')
    ocr = sub.add_parser('ocr', help='Read declared OCR requests and pin observation SHA (Paddle; run outside the sandbox)')
    ocr.add_argument('--manifest', type=Path, required=True)
    ocr.add_argument('--inputs', type=Path, help='JSON: original SHA-256 to local file path (not with --save)')
    ocr.add_argument('--id', action='append', help='Only these OCR input IDs')
    ocr.add_argument('--verify', action='store_true', help='Re-read and compare with the pinned SHA; write nothing')
    ocr.add_argument('--save', action='store_true', help='Upload the pinned observations to R2 (the one R2 write left to a thread)')
    clean = sub.add_parser('cleanup', help='Delete the OCR observations in R2 that the manifest no longer declares')
    clean.add_argument('--manifest', type=Path, required=True)
    args = parser.parse_args()
    manifest_arg = getattr(args, 'manifest', None)
    manifests = [manifest_arg] if isinstance(manifest_arg, Path) else manifest_arg
    if args.command == 'convert':
        poppler.require()
    holder = heavy_lock.acquire(args.command, targets=manifests or ())
    if holder is not None:
        atexit.register(holder.close)
    if args.command == 'schema':
        print(manifest.SCHEMA.read_text())
    elif args.command == 'check':
        paths = [args.manifest] if args.manifest else manifest.paths()
        count = declared = 0
        for path in paths:
            document = manifest.read(path)
            for conversion in document['conversions']:
                manifest.resolved_inputs(document, conversion)
                declared += len(conversion['expected_tables'])
            count += 1
        print(json.dumps({'valid': True, 'manifests': count, 'declared_tables': declared}))
    elif args.command == 'ocr' and args.save:
        document = manifest.read(args.manifest)
        saved = [item['id'] for _, item in manifest.ocr_inputs(document) if not args.id or item['id'] in args.id]
        for _, item in manifest.ocr_inputs(document):
            if item['id'] in saved:
                save_ocr(document, item)
        print(json.dumps({'saved': saved}, ensure_ascii=False))
    elif args.command == 'ocr':
        if args.inputs is None:
            parser.error('ocr requires --inputs unless --save')
        print(json.dumps(acquire_ocr(args.manifest, json.loads(args.inputs.read_text()),
                                     verify_only=args.verify, ids=args.id), ensure_ascii=False))
    elif args.command == 'originals':
        print(json.dumps(originals(args.manifest, args.output, remote=args.remote)))
    elif args.command == 'convert':
        result = convert(args.manifest, json.loads(args.inputs.read_text()), args.output, remote=args.remote,
                         conversion_ids=args.conversion)
        if args.conversion is None:
            result['kept'] = tables.keep(manifest.read(args.manifest), result)
        print(json.dumps(result))
    elif args.command == 'verify':
        output = args.output or BUILD / 'ingestion-verify'
        missing: list[str] = []
        if args.candidate is not None:
            if args.manifest:
                raise ValueError('Use either --candidate or --manifest')
            document = manifest.validate(json.loads((args.candidate / 'manifest.json').read_text()))
            runs = [(args.candidate / 'manifest.json', document, verify.candidate_locator(args.candidate))]
        else:
            runs = []
            for path in args.manifest or manifest.paths():
                document = manifest.read(path)
                try:
                    document['tables'], directory = tables.load(document, remote=args.remote)
                except (tables.Missing, *tables.BROKEN) as error:
                    missing.append(str(path))
                    print(json.dumps({'manifest': str(path), 'missing': str(error)}, ensure_ascii=False))
                    continue
                runs.append((path, document, verify.candidate_locator(directory)))
        summary = {}
        failed = False
        for path, document, locate in runs:
            target = document['target']
            name = f'{target["jurisdiction"]}-{target["fiscal_year"]}-{manifest.document_slot(target)}-{document["direction"]}'
            results = verify.verify_sums(document, locate, args.candidate)
            recheck = digit_recheck.Recheck.from_store(recheck_store_path(document), ask_missing=False)
            coverage = verify.verify_coverage(document, locate, args.candidate, recheck)
            for item in results:
                if item['table_id'] in coverage:
                    item['coverage'] = coverage[item['table_id']]
            report = verify.verify_report(path, document, results, output / f'{name}.json')
            if recheck.stats['questions']:
                report['jev'] = recheck.summary()
            print(json.dumps(report, ensure_ascii=False))
            for item in results:
                summary[item['status']] = summary.get(item['status'], 0) + 1
                failed |= item['status'] == verify.MISMATCH
                failed |= item.get('coverage', {}).get('status') == verify.MISMATCH
        print(json.dumps({'manifests': len(runs), 'missing': len(missing), 'tables': summary}, ensure_ascii=False))
        raise SystemExit(1 if failed or missing else 0)
    else:
        print(json.dumps({'removed': cleanup(manifest.read(args.manifest))}))


if __name__ == '__main__':
    main()
