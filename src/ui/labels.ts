import type { Signal } from '../obd/catalog';

const WHEEL: Record<string, string> = { FL: 'vorn links', FR: 'vorn rechts', RL: 'hinten links', RR: 'hinten rechts' };
const PER_WHEEL: [RegExp, string][] = [
  [/^I4_TPMS_POS_(..)$/, 'Sensorposition'], [/^I4_TP_SET_(..)$/, 'Solldruck'],
  [/^I4_TPMS_RX_(..)$/, 'Sensorempfang'], [/^I4_TPMS_BAT_(..)$/, 'Sensorbatterie (Monate)'],
  [/^I4_TP_(..)$/, 'Reifendruck'], [/^I4_TT_(..)$/, 'Reifentemperatur'], [/^I4_(..)_SPD$/, 'Radtempo'],
];

const LABELS: Record<string, string> = {
  I4_HVBAT_SOC_6F1: 'Ladestand', I4_HVBAT_SOC_MAX: 'Ladestand, max.', I4_HVBAT_SOC_MIN: 'Ladestand, min.',
  I4_HVBAT_CELL_V_MIN: 'Niedrigste Zellspannung', I4_HVBAT_CELL_V_MAX: 'Höchste Zellspannung',
  I4_HVBAT_CT_MIN: 'Zelltemperatur, min.', I4_HVBAT_CT_MAX: 'Zelltemperatur, max.', I4_HVBAT_T: 'Akkutemperatur',
  I4_HVBAT_V: 'Akkuspannung', I4_HVBAT_CURRENT: 'Akkustrom', I4_HVBAT_E_STORED: 'Energieinhalt',
  I4_HVBAT_E_CAP: 'Kapazität', I4_HVBAT_SOC: 'Ladestand', I4_HVBAT_C_SOC_MIN: 'Zell-Ladestand, min.',
  I4_HVBAT_C_SOC_MAX: 'Zell-Ladestand, max.', I4_CHG_PLUG_ST: 'Steckerstatus', I4_CHG_CABLE_I: 'Kabel ausgelegt für',
  I4_OBC_GRID_HZ: 'Netzfrequenz', I4_OBC_DERATING: 'Leistungsminderung', I4_OBC_EFF_CYCLE: 'Wirkungsgrad Ladevorgang',
  I4_OBC_EFF_DC: 'Wirkungsgrad DC', I4_OBC_PWR: 'Ladeleistung', I4_OBC_AC_V_1: 'Netzspannung L1',
  I4_OBC_AC_V_2: 'Netzspannung L2', I4_OBC_AC_V_3: 'Netzspannung L3', I4_OBC_HV_V: 'Ladespannung DC',
  I4_OBC_KL30_V: '12-V-Bordnetz', I4_OBC_AC_I_1: 'Netzstrom L1', I4_OBC_AC_I_2: 'Netzstrom L2',
  I4_OBC_AC_I_3: 'Netzstrom L3', I4_OBC_HV_I: 'Ladestrom DC', I4_EM_T_1: 'Motortemperatur 1',
  I4_EM_T_2: 'Motortemperatur 2', I4_EM_RPM: 'Motordrehzahl', I4_EM_TQ: 'Drehmoment',
  I4_EM_TQ_TGT: 'Drehmoment, angefordert', I4_DOOR_DRIVER: 'Fahrertür', I4_DOOR_PASSENGER: 'Beifahrertür',
  I4_DOOR_DRIVER_REAR: 'Tür hinten, Fahrerseite', I4_DOOR_PASSENGER_REAR: 'Tür hinten, Beifahrerseite',
  I4_HOOD: 'Fronthaube', I4_TRUNK: 'Heckklappe', I4_REAR_WINDOW: 'Heckscheibe', I4_CENTRAL_LOCK: 'Verriegelung',
  I4_VSS: 'Tempo', I4_ODO1: 'Kilometerstand 1', I4_ODO2: 'Kilometerstand 2', I4_AAT: 'Außentemperatur',
  I4_BC_AVG_CONS: 'Verbrauch, Bordcomputer', I4_BC_AVG_SPD: 'Durchschnittstempo, Bordcomputer',
  I4_BC_RANGE: 'Reichweite', I4_RBC_AVG_CONS: 'Verbrauch seit Reset', I4_RBC_AVG_SPD: 'Durchschnittstempo seit Reset',
  I4_CHG_FLAP_CLOSED: 'Ladeklappe geschlossen',
  I4_CHG_READY_6F1: 'Ladeschnittstelle bereit',
  I4_CHG_LED: 'Licht am Ladeanschluss',
  I4_CHG_PILOT_ACT: 'Pilotsignal aktiv',
  I4_CHG_PILOT_DUTY: 'Pilotsignal, Tastgrad',
  I4_CHG_PILOT_I: 'Erlaubter Ladestrom',
  I4_CHG_READY: 'Ladebereit',
  I4_DC_CTRL_1: 'DC-Ladesteuerung 1',
  I4_DC_CTRL_2: 'DC-Ladesteuerung 2',
  I4_DC_PERMIT: 'DC-Ladefreigabe',
  I4_DC_PLUG: 'DC-Stecker verbunden',
  I4_DC_CONTACTOR: 'DC-Ladeschütz',
  I4_DC_PIN_COVER: 'DC-Abdeckung offen',
  I4_EM_I_W: 'Motorstrom Phase W',
  I4_EM_I_V: 'Motorstrom Phase V',
  I4_EM_I_U: 'Motorstrom Phase U',
  I4_EM_I_EXC: 'Erregerstrom',
  I4_EM_INV_I_DC: 'Wechselrichter, Gleichstrom',
  I4_INV_T_U: 'Wechselrichter Phase U',
  I4_INV_T_V: 'Wechselrichter Phase V',
  I4_INV_T_W: 'Wechselrichter Phase W',
  I4_INV_T_GATE: 'Wechselrichter, Treiberplatine',
  I4_DCDC_T_BOARD: 'DC/DC-Wandler, Platine',
  I4_OBC_T_BOARD: 'Ladegerät, Platine',
  I4_EME_T_MC0: 'Antriebselektronik, Prozessor 0',
  I4_EME_T_MC2: 'Antriebselektronik, Prozessor 2',
  I4_BRAKE_P: 'Bremsdruck',
  I4_STEER_TQ: 'Lenkmoment',
  I4_NBT_WHL_SPD_1: 'Radsensor 1',
  I4_NBT_WHL_SPD_2: 'Radsensor 2',
  I4_NBT_WHL_SPD_3: 'Radsensor 3',
  I4_NBT_WHL_SPD_4: 'Radsensor 4',
  I4_GPS_SPD: 'Tempo laut GPS',
  I4_COMP_STATE: 'Klimakompressor',
  I4_AIR_DIST_L: 'Luftverteilung vorn links',
  I4_AIR_DIST_R: 'Luftverteilung vorn rechts',
  I4_HVAC_OFF: 'Klimaanlage aus',
  I4_HVAC_AUC: 'Automatische Umluft',
  I4_HVAC_RECIRC: 'Umluft',
  I4_SOH_MIN: 'Akkugesundheit, min.', I4_SOH_AVG: 'Akkugesundheit', I4_SOH_MAX: 'Akkugesundheit, max.',
  I4_CELL_V_MIN: 'Niedrigste Zellspannung', I4_CELL_V_MAX: 'Höchste Zellspannung',
  I4_RBC_DIST: 'Strecke seit Reset', I4_CABIN_T: 'Innenraumtemperatur', I4_IHX_AAT: 'Außentemperatur, Klima',
};

/** Ohne Übersetzung bleibt der englische Name aus dem Datensatz stehen. */
export function label(s: Signal): string {
  for (const [re, text] of PER_WHEEL) {
    const m = re.exec(s.id);
    if (m && WHEEL[m[1]]) return `${text} ${WHEEL[m[1]]}`;
  }
  return LABELS[s.id] ?? s.name;
}

const UNITS: Record<string, [string, number]> = {
  percent: ['%', 1], volts: ['V', 2], amps: ['A', 1], celsius: ['°C', 1], kilowattHours: ['kWh', 1],
  kilometersPerHour: ['km/h', 0], kilometers: ['km', 0], bars: ['bar', 2], watts: ['W', 0], rpm: ['U/min', 0],
  newtonMeters: ['Nm', 0], hertz: ['Hz', 1], kilowattHoursPer100Kilometers: ['kWh/100 km', 1], scalar: ['', 0],
};

export const num = (v: number, digits: number) =>
  v.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function format(s: Signal, v: number | null): string {
  if (v === null) return 'ungültig';
  const { unit } = s.fmt;
  if (unit === 'yesno') return v ? 'ja' : 'nein';
  if (unit === 'offon') return v ? 'an' : 'aus';
  if (unit === 'fahrenheit') return `${num(((v - 32) * 5) / 9, 0)} °C`;
  const [text, digits] = UNITS[unit] ?? [unit, 1];
  return `${num(v, s.id.includes('CELL_V') ? 3 : digits)} ${text}`.trim();
}
