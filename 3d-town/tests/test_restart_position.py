import sys,unittest
from types import SimpleNamespace as NS
sys.path.insert(0,'backend')
from sim.actions import Actions

class RestartPosition(unittest.TestCase):
 def fixture(self,can_stand=True):
  a=object.__new__(Actions);a._restart_positions=set();a.sim=NS(players={},clock=NS(hour_seconds=120))
  a.db=NS(get_user=lambda pid:{'id':pid});a.physics=NS(can_stand=lambda *p:can_stand)
  def body(pid,user,st):a.sim.players[pid]=NS(x=st['x'],y=st['y'],z=st['z'])
  def home(pid):a.sim.players[pid].x=0
  a.new_body=body;a.homes=NS(home_of=lambda pid:{'bed':'bed'},go_home_offline=home)
  a._loc=lambda b:None;a.catch_up=lambda hours:None
  return a
 def test_short_restart_keeps_valid_position(self):
  a=self.fixture();a.restore({1:{'x':100,'y':6,'z':200}},60,8)
  self.assertEqual(a.sim.players[1].x,100);self.assertIn(1,a._restart_positions)
 def test_long_absence_returns_home(self):
  a=self.fixture();a.restore({1:{'x':100,'y':6,'z':200}},1800,8)
  self.assertEqual(a.sim.players[1].x,0);self.assertNotIn(1,a._restart_positions)
 def test_obstructed_position_returns_home(self):
  a=self.fixture(False);a.restore({1:{'x':100,'y':6,'z':200}},60,8)
  self.assertEqual(a.sim.players[1].x,0)
if __name__=='__main__':unittest.main()
