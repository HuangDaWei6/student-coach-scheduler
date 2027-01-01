import importlib.util
import unittest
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
