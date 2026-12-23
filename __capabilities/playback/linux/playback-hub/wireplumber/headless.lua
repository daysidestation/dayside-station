-- A device with no screen has no signed-in seat. WirePlumber's default gate
-- then never starts Bluetooth audio: speakers connect but play nothing.
-- Loads after 50-bluez-config, before 90-enable-all.
bluez_monitor.properties["with-logind"] = false
