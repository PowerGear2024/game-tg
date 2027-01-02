"""Small transport regressions independent of the full city simulation."""
import pathlib,sys,unittest
from types import SimpleNamespace as NS
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'backend'))
from sim import tramline
from sim.townsfolk import Townsfolk

class Safety(unittest.TestCase):
    def test_vehicle_spacing_keeps_traffic_light_phase(self):
        self.assertEqual(tramline.HEADWAY % 24,0,'Every car must see the same 24-second signal phase as its timetable')

    def test_holiday_gathering_moves_off_rails(self):
        folk=object.__new__(Townsfolk)
        folk.sim=NS(nav=NS(nearest_free=lambda x,y,z,r:(x,y,z)),
                    physics=NS(terrain=lambda x,z:6.),
                    on_road=lambda x,z:False,where=lambda *p:(None,0,None))
        folk.on_rails=lambda x,z:abs(x)<2
        p=folk._ring(0,0,0)
        self.assertIsNotNone(p)
        self.assertFalse(folk.on_rails(p[0],p[2]),'Holiday spectators must stand outside the rail corridor')

if __name__=='__main__':unittest.main()
