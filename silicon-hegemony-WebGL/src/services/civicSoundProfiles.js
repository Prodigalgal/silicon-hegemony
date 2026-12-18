// Short procedural envelopes; the shared audio manager supplies gain, mute and unlocking.
const tone=(freq,endFreq,durationSec,type)=>Object.freeze({freq,endFreq,durationSec,type});
export const CIVIC_SOUND_PROFILES=Object.freeze({
    construction:tone(485,720,.16,'triangle'),
    upgrade:tone(680,990,.19,'sine'),
    delivery:tone(315,460,.115,'triangle'),
    civicResearch:tone(840,1260,.205,'sine'),
    civicTrade:tone(545,405,.14,'sine'),
    civicShortage:tone(290,225,.15,'triangle'),
});
