"""MusicXML cases for what no recorded page shows, written by homr's own generate_xml."""
import json, sys
import xml.etree.ElementTree as ET
from homr.music_xml_generator import XmlGeneratorArguments, generate_xml
from homr.transformer.vocabulary import EncodedSymbol as S

def s(rhythm, pitch='.', lift='.', art='.', slur='.', pos='.'):
    return S(rhythm, pitch, lift, art, slur, pos)
def n(rhythm, pitch, pos='upper', lift='_', art='_', slur='_'):
    return S(rhythm, pitch, lift, art, slur, pos)
C = S('chord')
clefs = [s('clef_G2', '_', '_', '_', '_', 'upper')]
grand = [s('clef_G2', '_', '_', '_', '_', 'upper'), C, s('clef_F4', '_', '_', '_', '_', 'lower')]

cases = {
  'articulations and octave shift': ([[*clefs, s('timeSignature4/4'), s('octaveShift_8va', pos='upper'),
      n('note_4', 'C5', art='fermata'), n('note_4', 'D5', art='staccato_accent'), n('note_4', 'E5', art='trill'),
      n('note_4', 'F5', art='tremolo'), s('barline'), s('octaveShiftStop', pos='upper'), n('note_2', 'G4', art='tenuto_turn'),
      s('dynamic_p', art='dynamic_piu', pos='upper'), n('note_2', 'A4'), s('barline')]], {}, None),
  'multi-measure rest': ([[*clefs, s('keySignature_-2'), s('timeSignature3/4'), s('rest_4m', '_', '_', '_', '_', 'upper'),
      s('barline'), n('note_2.', 'B4', lift='N'), s('barline'), s('measureRest', pos='upper'), s('barline')]], {}, None),
  'voltas and repeats': ([[*clefs, s('timeSignature2/4'), s('repeatStart'), n('note_2', 'C4'), s('barline'),
      s('voltaStart'), n('note_2', 'D4'), s('repeatEnd'), s('voltaStop'), s('voltaStart'), n('note_2', 'E4'), s('bolddoublebarline'),
      s('voltaDiscontinue')]], {'metronome': 96, 'large_page': True}, None),
  'late voice and cross-staff beam': ([[*grand, s('timeSignature2/4'),
      n('note_2', 'C3', 'lower'), C, n('note_8', 'E4', slur='beamStart'), n('note_8', 'F4', slur='beamContinue'),
      n('note_8', 'G3', 'lower', slur='beamContinue'), n('note_8', 'A3', 'lower', slur='beamStop'), s('barline'),
      n('rest_4', '_', 'upper2'), C, n('note_2', 'C4', 'lower'), n('note_4', 'D5', 'upper2'), s('barline'),
      n('note_8G', 'E5', 'upper'), n('note_4', 'D5'), n('note_16', 'C5', slur='beamStart'), n('note_16', 'B4', slur='beamStop'),
      n('note_8', 'A4'), C, n('note_2', 'D3', 'lower'), s('barline')]], {}, [('3', '4')]),
  'clef with octave and inherited time': ([[s('clef_G2_8vb', '_', '_', '_', '_', 'upper'), n('note_4', 'G3', lift='#'),
      n('note_4', 'G3', slur='slurStart'), n('note_4', 'G3', slur='slurStop'), s('barline'), n('note_2.', 'A3'), s('barline')],
      [*clefs, n('note_2.', 'G4', slur='slurStart_slurStop'), s('barline'), n('note_4', 'B4'), n('note_2', 'C5'), s('barline')]],
      {}, [('3', '4'), None]),
  'unsupported tokens are skipped': ([[*clefs, n('note_4', 'C4'), S('PAD'), n('note_4', 'D4'), S('BOS'), n('note_2', 'E4'),
      s('barline')]], {}, None),
}
out = {}
for name, (staffs, args, inherited) in cases.items():
    xml = generate_xml(XmlGeneratorArguments(args.get('large_page'), args.get('metronome')), staffs, name, inherited)
    fields = lambda x: [x.rhythm, x.pitch, x.lift, x.articulation, x.slur, x.position]
    out[name] = {'staffs': [[fields(x) for x in staff] for staff in staffs], 'args': args,
                 'inherited': [list(t) if t else None for t in inherited] if inherited else None,
                 'xml': ET.tostring(xml, encoding='unicode')}
json.dump(out, open(sys.argv[1], 'w'), indent=1)
for name, case in out.items():
    print(name, len(case['xml']), [t for t in ['<forward', '<octave-shift', '<multiple-rest', '<fermata', '<metronome', '<page-layout', '<ending', '<grace', '<tremolo', 'other-dynamics', '<clef-octave-change'] if t in case['xml']])
