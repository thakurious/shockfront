"""Which takes became the score, and which parts of them. (take, [(from s, to s), ...], loudness, even)

The fights are at 120 beats a minute, so parts are cut on whole bars (2 s) and join up. `even` lifts the quiet stretches of a
piece that has to stay audible under engines. Judged by measurement and spectrogram, not by ear: change what doesn't work.
"""
BED, FIGHT = -21, -17
PICKS = {
    'title1': ('title_2', [(0, 168)], -18, False),
    'dead1': ('dead_3', [(0, 23)], -18, False),
    'drift1': ('bed_drift_3', [(0, 186)], BED, True), 'drift2': ('bed_drift_0', [(0, 186)], BED, True),
    'canyon1': ('bed_canyon_1', [(0, 192)], BED, True), 'canyon2': ('bed_canyon_2', [(0, 189)], BED, True),
    'ice1': ('bed_ice_1', [(1, 194)], BED, True), 'ice2': ('bed_ice_3', [(2, 180)], BED, True),
    'wreck1': ('bed_wreck_2', [(0, 180)], BED, True), 'wreck2': ('bed_wreck_4', [(4, 188)], BED, True),
    'dread1': ('bed_dread_5', [(16, 194)], BED + 1, True), 'dread2': ('bed_dread_2', [(8, 175)], BED + 1, True),
    'hunt1': ('fight_hunt_3', [(32, 80), (92, 126)], FIGHT, False), 'hunt2': ('fight_hunt_4', [(4, 48), (68, 92), (112, 126)], FIGHT, False),
    'steel1': ('fight_steel_4', [(8, 128)], FIGHT, False), 'steel2': ('fight_steel_3', [(12, 128)], FIGHT, False),
    'pulse1': ('fight_pulse_4', [(0, 126)], FIGHT, False), 'pulse2': ('fight_pulse_1', [(0, 126)], FIGHT, False),
    'capital1': ('fight_capital_3', [(0, 126)], FIGHT, False), 'capital2': ('fight_capital_1', [(48, 126)], FIGHT, False),
}
