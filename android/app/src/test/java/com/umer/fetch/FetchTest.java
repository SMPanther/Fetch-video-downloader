package com.umer.fetch;

import static org.junit.Assert.*;

import org.junit.Test;

public class FetchTest {
  @Test
  public void versionsAreNumeric() {
    assertTrue(Updates.newer("2026.12.12", "2026.9.30"));
    assertTrue(Updates.newer("v1.11.0", "1.2.0"));
    assertFalse(Updates.newer("v1.2.0", "1.2.0"));
    assertFalse(Updates.newer("1.2.0", "1.2.0.1"));
    assertThrows(IllegalArgumentException.class, () -> Updates.newer("unknown", "1.2.0"));
  }

  @Test
  public void onlyMediaWebLinksAreAccepted() {
    assertEquals("https://example.org/video", Downloads.url("https://example.org/video"));
    for (String bad :
        new String[] {"file:///test", "--version", "https://me@example.org", "data:test"})
      assertThrows(IllegalArgumentException.class, () -> Downloads.url(bad));
  }

  @Test
  public void playlistNamesAreSinglePathComponents() {
    String group = Support.safe("A playlist / trip: 2026");
    assertFalse(group.contains("/"));
    assertFalse(group.contains(":"));
    assertFalse(Support.safe("..").equals(".."));
    assertEquals("Travel 2026", Support.safe("Travel 2026"));
  }

  @Test
  public void retryReasonsAreUsefulWithoutPrivateData() {
    String error =
        Support.failure(
            new Exception("requested format is not available https://example.org/private"));
    assertTrue(error.contains("quality"));
    assertFalse(error.contains("https"));
    assertTrue(Support.failure(new Exception("No space left")).contains("storage"));
    assertTrue(Support.failure(new Exception("HTTP 429")).contains("Rate limited"));
  }

  @Test
  public void nightlyDatesAndFileDigests() {
    assertTrue(Updates.newer("2026.12.22.232701", "2026.12.12"));
    assertEquals("0001ff", Updates.hex(new byte[] {0, 1, -1}));
  }
}
