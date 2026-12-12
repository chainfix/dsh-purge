import os
from pathlib import Path
import runpy
import signal
import tempfile
import unittest
from unittest.mock import patch


helper = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts' / 'reload-dsh.py'))


class WorkerTest(unittest.TestCase):
    def test_exact_arguments_and_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            proc = Path(tmp)
            (proc / 'exe').symlink_to('/usr/bin/node')
            cmdline = proc / 'cmdline'
            for args, expected in [
                ('node /usr/bin/dsh --profile acp', True),
                ('/usr/bin/node /usr/bin/dsh --profile acp', True),
                ('sh -c node /usr/bin/dsh --profile acp', False),
                ('node /usr/bin/dsh --profile web', False),
                ('node /usr/bin/dsh --profile web acp', False),
                ('node /usr/bin/dsh --profile acp extra', False),
            ]:
                cmdline.write_bytes(b'\0'.join(args.encode().split()) + b'\0')
                self.assertEqual(helper['matches'](proc), expected, args)
            cmdline.write_bytes(b'node\0/usr/bin/dsh\0--profile\0acp\0')
            with patch.object(os, 'getuid', return_value=os.getuid() + 1):
                self.assertFalse(helper['matches'](proc))
            (proc / 'exe').unlink()
            (proc / 'exe').symlink_to('/bin/bash')
            self.assertFalse(helper['matches'](proc))

    def test_stop_only_signals_a_verified_process_handle(self):
        stop = helper['stop']
        with patch.object(os, 'pidfd_open', return_value=71) as opened, \
                patch.object(os, 'close') as close, \
                patch.object(signal, 'pidfd_send_signal') as send, \
                patch.dict(stop.__globals__, matches=lambda proc: proc.name == '42'):
            with self.assertRaises(ValueError):
                stop(43)
            send.assert_not_called()
            close.assert_called_once_with(71)
            stop(42)
            opened.assert_called_with(42)
            send.assert_called_once_with(71, signal.SIGTERM)
            self.assertEqual(close.call_count, 2)


if __name__ == '__main__':
    unittest.main()
