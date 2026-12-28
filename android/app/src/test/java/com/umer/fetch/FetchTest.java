package com.umer.fetch;

import org.junit.Test;
import static org.junit.Assert.*;

public class FetchTest {
    @Test public void versionsAreNumeric() {
        assertTrue(Updates.newer("2026.12.12","2026.9.30"));
        assertTrue(Updates.newer("v1.11.0","1.2.0"));
        assertFalse(Updates.newer("v1.2.0","1.2.0"));
        assertFalse(Updates.newer("1.2.0","1.2.0.1"));
        assertThrows(IllegalArgumentException.class, () -> Updates.newer("unknown","1.2.0"));
    }
    @Test public void onlyMediaWebLinksAreAccepted() {
        assertEquals("https://example.org/video",Downloads.url("https://example.org/video"));
        for (String bad:new String[]{"file:///test","--version","https://me@example.org","data:test"})
            assertThrows(IllegalArgumentException.class, () -> Downloads.url(bad));
    }
}
