package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class PlaceLabelTest {
    @Test public void prepositionAndShortName() {
        assertEquals("In office", PlaceLabel.of("Office Screen", "Office", "in"));
        assertEquals("On piano", PlaceLabel.of("Piano Tablet", "Piano", "on"));
        assertEquals("In living room", PlaceLabel.of("Living Room TV", "Living Room", "in"));
    }

    @Test public void yamlTrueMissingAndJunkAreOn() {
        assertEquals("On piano", PlaceLabel.of("Piano Tablet", "Piano", Boolean.TRUE));
        assertEquals("On piano", PlaceLabel.of("Piano Tablet", "Piano", null));
        assertEquals("On piano", PlaceLabel.of("Piano Tablet", "Piano", "under"));
        assertEquals("In office", PlaceLabel.of("Office Screen", "Office", " IN "));
        assertEquals("on", PlaceLabel.preposition(Boolean.TRUE));
        assertEquals("on", PlaceLabel.preposition(JSONObject.NULL));
    }

    @Test public void noShortNameIsGuessedFromTheName() {
        assertEquals("In den", PlaceLabel.of("Den TV", "", "in"));
        assertEquals("On garage", PlaceLabel.of("Garage Display", null, null));
        assertEquals("", PlaceLabel.of("", "", "in"));
    }

    @Test public void initialismsKeepTheirCapitals() {
        assertEquals("In office TV", PlaceLabel.of("x", "Office TV", "in"));
    }

    @Test public void inASentence() {
        assertEquals("in office", PlaceLabel.inSentence("Office Screen", "Office", "in"));
        assertEquals("on red headset", PlaceLabel.inSentence("Red Headset", "Red Headset", true));
    }

    @Test public void deviceObject() throws Exception {
        assertEquals("In office", PlaceLabel.of(new JSONObject().put("id", "fleet:office-tv").put("name", "Office Screen")
                .put("shortName", "Office").put("preposition", "in")));
        assertEquals("On piano", PlaceLabel.of(new JSONObject().put("shortName", "Piano").put("preposition", true)));
        assertEquals("", PlaceLabel.of((JSONObject) null));
    }
}
