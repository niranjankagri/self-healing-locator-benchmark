package com.niranjankagri.benchmark;

import com.epam.healenium.SelfHealingDriver;
import org.openqa.selenium.By;
import org.openqa.selenium.NoSuchElementException;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * Page object for any page of the benchmark application. Only {@link #lookUp} goes through Healenium; everything
 * that prepares the page uses the plain driver underneath, so it can never be healed or learned.
 */
class LookupPage {

    private static final Duration READY = Duration.ofSeconds(5);

    private final SelfHealingDriver healing;
    private final WebDriver plain;
    private final String baseUrl;
    private final HttpClient http = HttpClient.newHttpClient();

    LookupPage(SelfHealingDriver healing, String baseUrl) {
        this.healing = healing;
        this.plain = healing.getDelegate();
        this.baseUrl = baseUrl;
    }

    /** Deploys the release at the same URL, opens the page and brings it to the state of the test. */
    void open(Lookup lookup, String release) throws IOException, InterruptedException {
        HttpResponse<Void> deployed = http.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__release?to=" + release))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.discarding());
        if (deployed.statusCode() != 204) {
            throw new IOException("Could not deploy " + release + ": HTTP " + deployed.statusCode());
        }
        plain.get(baseUrl + "/app/" + lookup.page());
        for (Lookup.Step step : lookup.setup()) {
            if (!step.action().equals("click")) {
                throw new IllegalArgumentException("Unsupported setup step: " + step.action());
            }
            plain.findElement(step.target().on(release).toBy()).click();
        }
        if (lookup.ready() != null) {
            new WebDriverWait(plain, READY).until(
                    ExpectedConditions.presenceOfElementLocated(lookup.ready().on(release).toBy()));
        }
    }

    /** True when the locator still works without any healing. */
    boolean matches(By locator) {
        return !plain.findElements(locator).isEmpty();
    }

    /** The lookup under test: learned on the original release, healed on the modified one. */
    boolean lookUp(By locator) {
        try {
            healing.findElement(locator);
            return true;
        } catch (NoSuchElementException e) {
            return false;
        }
    }
}
