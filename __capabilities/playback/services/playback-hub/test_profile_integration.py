from pathlib import Path
import unittest

MODULE = Path(__file__).resolve().parent
DEVICE = {'slot':7,'color':'white','mac':'AA:BB:CC:DD:EE:07','name':'musiCozy',
          'queue':'767429','shuffle':False,'wind_down':{'fallback_queue':'697317'}}

class ControlIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import sys
        sys.path.insert(0,str(MODULE))
        import avrcp_dispatch
        cls.avrcp=avrcp_dispatch

    def test_next_key_variants_use_same_profile_message(self):
        for key in [self.avrcp.KEY_NEXTSONG,self.avrcp.KEY_FORWARD,self.avrcp.KEY_FASTFORWARD]:
            self.assertEqual(self.avrcp.command_for_key(key, True), ['script-message','hub-next'])
            self.assertEqual(self.avrcp.command_for_key(key, False), ['playlist-next'])

class DashboardIntegration(unittest.TestCase):
    def test_next_does_not_refresh_or_replace_profile_playlist(self):
        import web
        from unittest.mock import patch
        handler = web.Handler.__new__(web.Handler)
        handler._json = lambda *args: None
        with patch.object(web, 'read_devices', return_value=[DEVICE]), \
             patch.object(web, 'mpv_command', return_value={'error':'success'}) as command:
            handler._playback(7, 'next')
            self.assertEqual(command.call_args.args[1], ['script-message','hub-next'])


if __name__ == '__main__':
    unittest.main()
