import importlib.util
import unittest
import json
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('backup_v2', Path(__file__).parents[1] / 'backup-v2' / 'backup.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


def encode(value):
    if isinstance(value, bool): return {'booleanValue': value}
    if isinstance(value, int): return {'integerValue': str(value)}
    if isinstance(value, str): return {'stringValue': value}
    if isinstance(value, list): return {'arrayValue': {'values': [encode(x) for x in value]}}
    return {'mapValue': {'fields': {k: encode(v) for k, v in value.items()}}}


def document(value, timestamp='time1'):
    return {'fields': encode(value)['mapValue']['fields'], 'updateTime': timestamp}


class BackupTests(unittest.TestCase):
    def test_audit_pagination_and_timestamp_decoding(self):
        log = document({'uid': 'editor', 'summary': 'test'})
        log['name'] = 'projects/test/databases/(default)/documents/auditLogs/r1-1'
        log['fields']['at'] = {'timestampValue': '2027-01-01T00:00:00Z'}
        with patch.object(backup, 'request_json', side_effect=[{'documents': [log], 'nextPageToken': 'next'}, {}]) as request:
            logs = backup.read_audit_logs('test')
            self.assertEqual(logs[0]['at'], '2027-01-01T00:00:00Z')
            self.assertEqual(logs[0]['id'], 'r1-1')
            self.assertIn('pageToken=next', request.call_args_list[1].args[0])

    def test_backup_keeps_importable_records_and_audit_history(self):
        records = {'students': [], 'coaches': [], 'schedules': []}
        with patch.object(backup, 'read_workspace', return_value=records), patch.object(backup, 'read_audit_logs', return_value=[{'uid': 'editor'}]):
            data = json.loads(backup.read_backup('test'))
            self.assertEqual(data['auditLogs'], [{'uid': 'editor'}])
            self.assertEqual(data['schedules'], [])

    def test_cleanup_only_deletes_expired_backed_up_ids(self):
        logs = [{'id': 'r1-1', 'expireAt': '2000-01-01T00:00:00Z'},
                {'id': 'r2-1', 'expireAt': '2999-01-01T00:00:00Z'},
                {'id': '../other', 'expireAt': '2000-01-01T00:00:00Z'},
                {'id': 'r3-1', 'expireAt': 'invalid'}]
        with patch.object(backup, 'request_json') as request:
            backup.purge_expired_audit_logs('test', logs)
            self.assertEqual(request.call_count, 1)
            self.assertTrue(request.call_args.args[0].endswith('/auditLogs/r1-1'))
            self.assertEqual(request.call_args.kwargs['method'], 'DELETE')

    def test_rotation_cleans_audit_only_after_confirmed_upload(self):
        data = json.dumps({'auditLogs': [{'id': 'r1-1'}]}).encode()
        uploaded = {'id': 3, 'name': 'scheduler-2027-01-01.json', 'size': len(data), 'state': 'uploaded'}
        for success in [True, False]:
            responses = [{'visibility': 'private', 'private': True}, {'id': 1}, [],
                         uploaded if success else backup.BackupError('upload failed')]
            with patch.object(backup, 'request_json', side_effect=responses), patch.object(backup, 'sign_in', return_value='test'), patch.object(backup, 'read_backup', return_value=data), patch.object(backup, 'purge_expired_audit_logs') as purge:
                if success:
                    backup.rotate_backup('test/private', 'test', '2027-01-01')
                    purge.assert_called_once_with('test', [{'id': 'r1-1'}])
                else:
                    with self.assertRaises(backup.BackupError):
                        backup.rotate_backup('test/private', 'test', '2027-01-01')
                    purge.assert_not_called()

    def test_legacy(self):
        records = {'students': [], 'coaches': [], 'schedules': [{'id': 'a'}]}
        with patch.object(backup, 'request_json', return_value=document({'revision': 1, 'records': records})):
            self.assertEqual(backup.read_workspace('test'), records)

    def test_paginated_v2_includes_all_live_lessons(self):
        meta = document({'schemaVersion': 2, 'revision': 8, 'generation': 'test-gen', 'students': [], 'coaches': []})
        pages = [meta, {'documents': [document({'revision': 7, 'deleted': False, 'record': {'id': 'a'}})], 'nextPageToken': 'next'},
                 {'documents': [document({'revision': 8, 'deleted': True, 'record': {'id': 'b'}})]}, meta]
        with patch.object(backup, 'request_json', side_effect=pages) as request:
            self.assertEqual(backup.read_workspace('test')['schedules'], [{'id': 'a'}])
            self.assertIn('pageToken=next', request.call_args_list[2].args[0])

    def test_retry_when_workspace_changes(self):
        one = document({'schemaVersion': 2, 'revision': 8, 'generation': 'test', 'students': [], 'coaches': []})
        two = document({'schemaVersion': 2, 'revision': 9, 'generation': 'test', 'students': [], 'coaches': []}, 'time2')
        with patch.object(backup, 'request_json', side_effect=[one, {}, two, two, {}, two]):
            self.assertEqual(backup.read_workspace('test')['schedules'], [])

    def test_unknown_format_and_inconsistent_rows_stop_backup(self):
        for meta, rows in [({'schemaVersion': 3}, []),
                           ({'schemaVersion': 2, 'revision': 8, 'generation': 'test', 'students': [], 'coaches': []},
                            [document({'revision': 9, 'deleted': False, 'record': {'id': 'a'}})])]:
            root = document(meta)
            with patch.object(backup, 'request_json', side_effect=[root, {'documents': rows}, root]):
                with self.assertRaises(backup.BackupError): backup.read_workspace('test')


if __name__ == '__main__':
    unittest.main()
