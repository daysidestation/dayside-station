-- Dayside Station audio intake. A phone streaming TO the hub (A2DP sink role) must
-- never be linked to the default sink (a child's headset): the intake loop
-- links it to its own daylight-intake.<id> sink. The hub is never a phone's
-- hands-free unit: hfp_hf/hsp_hs are left out so calls never route here.
-- Loads after 50-bluez-config, before 90-enable-all.
bluez_monitor.properties["bluez5.roles"] = "[ a2dp_sink a2dp_source bap_sink bap_source hfp_ag hsp_ag ]"
table.insert(bluez_monitor.rules, {
  matches = { { { "node.name", "matches", "bluez_input.*" } } },
  apply_properties = { ["node.autoconnect"] = false },
})
