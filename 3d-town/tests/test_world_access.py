import sys,unittest,math
sys.path.insert(0,'backend')
import cityworld
from world.physics import Physics
from sim.tramline import Line
class WorldAccess(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  solid,cls.world=cityworld.load('shared/world');cls.ph=Physics(solid)
 def test_t27_hull_stays_outside_homes(self):
  ln=Line(next(t for t in self.world['transit'] if t['id']=='t27'));bad=[]
  for d in (0,1):
   for s in range(int(ln.track.len)):
    for off in (-1.2,0,1.2):
     x,y,z=ln.track.at(s,ln.off(d,s)+off);y=self.ph.height(x,z)
     b=self.ph.locate(x,y+.2,z)[0]
     if b:bad.append((b,s))
  self.assertEqual(bad[:8],[],f'{len(bad)} hull samples enter buildings')
 def test_sportyvna_has_open_approach(self):
  p=next(p for p in self.world['props'] if p['id']=='metro_entrance_k8')
  for d in (4.2,5.,6.,8.):
   x=p['x']+math.sin(p['rotY'])*d;z=p['z']+math.cos(p['rotY'])*d
   self.assertTrue(self.ph.can_stand(x,z,p.get('y',0)+.4),(d,'blocked approach'))
   self.assertIsNone(self.ph.locate(x,p.get('y',0)+.1,z)[0],(d,'faces a building'))
if __name__=='__main__':unittest.main()
