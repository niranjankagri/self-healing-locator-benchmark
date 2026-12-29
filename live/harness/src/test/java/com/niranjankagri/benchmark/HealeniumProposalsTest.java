package com.niranjankagri.benchmark;

import com.epam.healenium.SelfHealingDriver;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import org.openqa.selenium.Capabilities;
import org.openqa.selenium.HasCapabilities;
import org.openqa.selenium.chrome.ChromeDriver;
import org.openqa.selenium.chrome.ChromeOptions;
import org.testng.Assert;
import org.testng.annotations.AfterClass;
import org.testng.annotations.BeforeClass;
import org.testng.annotations.DataProvider;
import org.testng.annotations.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Runs every lookup of the extended and holdout pages through the real Healenium: once on the original release, so
 * Healenium saves the element, and once on the modified release, where the locator is broken. The answers are
 * written down without judging them; the benchmark compares them with the expected elements afterwards.
 *
 * <p>Started by {@code npm run benchmark:live}, which serves the pages and passes the system properties.
 */
public class HealeniumProposalsTest {

    private static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

    private final List<Proposal> proposals = new ArrayList<>();
    private SelfHealingDriver driver;
    private RecordingHealingService recorder;
    private LookupPage page;
    private String browserVersion;

    @BeforeClass
    public void startBrowser() {
        ChromeOptions options = new ChromeOptions();
        if (Boolean.parseBoolean(System.getProperty("headless", "true"))) {
            options.addArguments("--headless=new");
        }
        // The upstream window size: positions are part of what Healenium compares
        options.addArguments("--window-size=1280,900", "--disable-search-engine-choice-screen");
        ChromeDriver chrome = new ChromeDriver(options);
        Capabilities capabilities = ((HasCapabilities) chrome).getCapabilities();
        browserVersion = capabilities.getBrowserName() + " " + capabilities.getBrowserVersion();
        driver = SelfHealingDriver.create(chrome);
        recorder = new RecordingHealingService(driver.getCurrentEngine());
        driver.getCurrentEngine().setHealingService(recorder);
        page = new LookupPage(driver, required("bench.baseUrl", System.getProperty("bench.baseUrl")));
    }

    @DataProvider
    public Object[][] lookups() throws IOException {
        Lookup[] all = JSON.readValue(Path.of(required("BENCH_LOOKUPS", System.getenv("BENCH_LOOKUPS"))).toFile(), Lookup[].class);
        Object[][] rows = new Object[all.length][];
        for (int i = 0; i < all.length; i++) {
            rows[i] = new Object[]{all[i]};
        }
        return rows;
    }

    @Test(dataProvider = "lookups", description = "Healenium answers a lookup whose locator the release broke")
    public void tc001_recordsHealeniumsProposal(Lookup lookup) throws Exception {
        Proposal proposal;
        try {
            page.open(lookup, "v1");
            Assert.assertTrue(page.lookUp(lookup.originalLocator().toBy()), "found on the original release");
            page.open(lookup, "v2");
            Assert.assertFalse(page.matches(lookup.originalLocator().toBy()), "still matches without healing");
            recorder.reset();
            page.lookUp(lookup.originalLocator().toBy());
            Proposal healed = recorder.last(lookup.lookupId());
            proposal = healed == null ? Proposal.notHealed(lookup.lookupId()) : healed;
        } catch (Exception | AssertionError e) {
            proposals.add(Proposal.error(lookup.lookupId(), String.valueOf(e.getMessage()).lines().findFirst().orElse("")));
            throw e;
        }
        proposals.add(proposal);
    }

    @AfterClass(alwaysRun = true)
    public void writeResults() throws IOException {
        if (driver != null) {
            driver.quit();
        }
        Path output = Path.of(required("BENCH_OUTPUT", System.getenv("BENCH_OUTPUT")));
        Files.createDirectories(output.toAbsolutePath().getParent());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("browser", browserVersion);
        result.put("proposals", proposals);
        JSON.writeValue(output.toFile(), result);
    }

    private static String required(String name, String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing setting " + name + ": start this suite with npm run benchmark:live");
        }
        return value;
    }
}
