package com.kairema.app.verify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VerifyRulesTest {

    @Test
    fun shortNameDropsProviderPrefix() {
        assertEquals("o3-mini", VerifyRules.shortName("openai/o3-mini"))
        assertEquals("deepseek-chat", VerifyRules.shortName("  DeepSeek-Chat "))
    }

    @Test
    fun openAiReasoningModelsAreDetected() {
        assertTrue(VerifyRules.isOpenAiReasoning("o1"))
        assertTrue(VerifyRules.isOpenAiReasoning("o4-mini"))
        assertTrue(VerifyRules.isOpenAiReasoning("openai/o3"))
        assertTrue(VerifyRules.isOpenAiReasoning("gpt-5.1"))
        assertFalse(VerifyRules.isOpenAiReasoning("gpt-4o"))
        assertFalse(VerifyRules.isOpenAiReasoning("gemini-2.5-flash"))
    }

    @Test
    fun deepSeekReasonerIsDetectedButChatIsNot() {
        assertTrue(VerifyRules.isDeepSeekReasoner("deepseek-reasoner"))
        assertTrue(VerifyRules.isDeepSeekReasoner("deepseek-r1"))
        assertTrue(VerifyRules.isDeepSeekReasoner("deepseek/deepseek-r1-distill"))
        assertFalse(VerifyRules.isDeepSeekReasoner("deepseek-chat"))
    }

    @Test
    fun temperatureIsSkippedForThinkingAndReasoningModels() {
        assertTrue(VerifyRules.allowTemperature("claude-haiku-5-5", thinking = false))
        assertFalse(VerifyRules.allowTemperature("claude-haiku-5-5", thinking = true))
        assertFalse(VerifyRules.allowTemperature("o3", thinking = false))
        assertFalse(VerifyRules.allowTemperature("deepseek-reasoner", thinking = false))
        assertTrue(VerifyRules.allowTemperature("deepseek-chat", thinking = false))
        assertTrue(VerifyRules.allowTemperature("llama-3.3-70b-versatile", thinking = false))
    }

    @Test
    fun temperatureIsClampedPerProvider() {
        assertEquals(1.0, VerifyRules.clampTemp(3.0, anthropic = true), 0.0)
        assertEquals(2.0, VerifyRules.clampTemp(3.0, anthropic = false), 0.0)
        assertEquals(0.0, VerifyRules.clampTemp(-1.0, anthropic = false), 0.0)
        assertEquals(0.1, VerifyRules.clampTemp(0.1, anthropic = true), 1e-9)
        assertEquals(1.0, VerifyRules.clampTemp(Double.NaN, anthropic = false), 0.0)
    }

    @Test
    fun reasoningOpenAiGetsCompletionTokenField() {
        assertEquals("max_completion_tokens", VerifyRules.tokenField("https://api.openai.com/v1", "o3-mini"))
        assertEquals("max_tokens", VerifyRules.tokenField("https://api.openai.com/v1", "gpt-4o"))
        assertEquals("max_tokens", VerifyRules.tokenField("https://openrouter.ai/api/v1", "openai/o3"))
    }

    @Test
    fun thinkBudgetIsCappedOnlyWhenVerifyIsOn() {
        assertEquals(1024, VerifyRules.thinkBudget(rcap = true))
        assertEquals(4000, VerifyRules.thinkBudget(rcap = false))
    }

    @Test
    fun openAiReasoningEffortIsLowAndMinimalForGpt5Critic() {
        val api = "https://api.openai.com/v1"
        assertEquals("low", VerifyRules.reasoningEffort(api, "o3-mini", critic = false))
        assertEquals("у o-серий minimal не принимается", "low", VerifyRules.reasoningEffort(api, "o3", critic = true))
        assertEquals("low", VerifyRules.reasoningEffort(api, "gpt-5", critic = false))
        assertEquals("minimal", VerifyRules.reasoningEffort(api, "gpt-5.1", critic = true))
    }

    @Test
    fun plainOpenAiModelsGetNoEffortParameter() {
        assertNull(VerifyRules.reasoningEffort("https://api.openai.com/v1", "gpt-4o", critic = false))
    }

    @Test
    fun openRouterGetsEffortLowForAnyModel() {
        assertEquals("low", VerifyRules.reasoningEffort("https://openrouter.ai/api/v1", "deepseek/deepseek-r1", critic = false))
        assertEquals("low", VerifyRules.reasoningEffort("https://openrouter.ai/api/v1", "openai/gpt-4o", critic = true))
    }

    @Test
    fun providersWithoutEffortParameterGetNothing() {
        assertNull(VerifyRules.reasoningEffort("https://api.deepseek.com/v1", "deepseek-reasoner", critic = false))
        assertNull(VerifyRules.reasoningEffort("https://api.groq.com/openai/v1", "qwen/qwen3-32b", critic = false))
        assertNull(VerifyRules.reasoningEffort("https://api.anthropic.com/v1", "claude-haiku-5-5", critic = false))
    }
}
