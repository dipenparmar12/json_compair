// Test the parseFlexibleJSON function with a Python dict payload
const { parseFlexibleJSON } = require('../v6/utils/json_utils.js');

// Synthetic sensor & calibration profile in Python dict syntax
const testData = `{'spindle_output_kw': 20.627267924931886, 'frame_thermal_resistance': 12.66, 'cooling_fan_rating': 8.0, 'ambient_target_c': 23.5, 'pump_eff': 0.525, 'flow_liters_per_hr': 69.0, 'tank_location': 'upper_bay', 'tank_capacity_l': 37.999992468205484, 'coolant_type': 'synthetic', 'seal_leakage_ratio': 0.15, 'hose_insulation_r': 2.1, 'bed_area_cm2': 1110.0, 'bed_area_calibrated': 1461.2032455789276, 'heater_eff': 0.663, 'heater_output_kw': 26.186002815507894, 'heater_type': 'ceramic', 'standby_temp_c': 19.5, 'airflow_rate_ach': 0.29, 'led_ave_lm_per_watt': 59, 'idle_annual_draw': 2199.255, 'shield_coating': False, 'calibration_zones': [{'Area': 38.010099384247326, 'Angle': 178.70000000000005, 'Tilt': 26.6}, {'Area': 38.010099384247326, 'Angle': 268.70000000000005, 'Tilt': 26.6}], 'sensor_avg_angle': 88.7, 'sensor_avg_tilt': 26.6, 'aux_output_kw': 0.0, 'total_led_lumens': 37740.0, 'profile_zone_code': 'T', 'side_panel_r_value': 9.09, 'exhaust_booster': False, 'lens_transmittance': 0.5, 'lens_u_factor': 0.65}`;

console.log('Testing parseFlexibleJSON with Python dict data...\n');

try {
  const result = parseFlexibleJSON(testData);
  console.log('✓ Parsing succeeded!');
  console.log('\nFormatted result:');
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error('✗ Parsing failed:');
  console.error(err.message);
}
