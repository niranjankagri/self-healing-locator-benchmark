package com.niranjankagri.benchmark;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import org.openqa.selenium.By;

import java.util.List;

/**
 * One lookup of the benchmark: how to reach the page state and which locator the test uses. The file it comes from
 * holds no expected target, so the harness cannot know which element would be right.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Lookup(String lookupId, String page, List<Step> setup, PerRelease ready, Locator originalLocator) {

    /** A locator in the benchmark's own notation. */
    public record Locator(String by, String value) {

        /** The Selenium form; an id stays {@code By.id}, because Healenium builds its answer in the same kind. */
        public By toBy() {
            return switch (by) {
                case "id" -> By.id(value);
                case "css" -> By.cssSelector(value);
                case "xpath" -> By.xpath(value);
                default -> throw new IllegalArgumentException("Unknown locator kind: " + by);
            };
        }
    }

    /** The same element on both releases. */
    public record PerRelease(Locator v1, Locator v2) {

        public Locator on(String release) {
            return release.equals("v1") ? v1 : v2;
        }
    }

    /** A click that prepares the page state. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Step(String action, PerRelease target) {
    }

    /** The test report names each run after its lookup. */
    @Override
    public String toString() {
        return lookupId;
    }
}
