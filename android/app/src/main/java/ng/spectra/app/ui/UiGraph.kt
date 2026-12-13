package ng.spectra.app.ui

import androidx.lifecycle.ViewModelProvider
import ng.spectra.app.data.SessionManager

/**
 * Everything the screens need from the outside, in one place. [ng.spectra.app.AppGraph] is the real
 * one; tests build a small one over fakes. A new screen adds a member here instead of widening
 * [AppRoot]'s signature.
 */
interface UiGraph {
    val sessions: SessionManager

    /** Where a file she made or he sent can be fetched from, for sharing it out. */
    val files: ng.spectra.app.data.LibraryGateway
    val pairFactory: ViewModelProvider.Factory
    val homeFactory: ViewModelProvider.Factory
    val newChannelFactory: ViewModelProvider.Factory
    fun chatFactory(target: ChatTarget): ViewModelProvider.Factory
    val teamFactory: ViewModelProvider.Factory
    val workFactory: ViewModelProvider.Factory
    fun runDetailFactory(id: Long): ViewModelProvider.Factory
    val newTaskFactory: ViewModelProvider.Factory
    fun attachFactory(channelId: String): ViewModelProvider.Factory
    fun voiceFactory(channelId: String): ViewModelProvider.Factory
    val meFactory: ViewModelProvider.Factory
    val memoryFactory: ViewModelProvider.Factory
    val briefFactory: ViewModelProvider.Factory
    val controlFactory: ViewModelProvider.Factory
    val pauseFactory: ViewModelProvider.Factory
    val activityFactory: ViewModelProvider.Factory
    val appsFactory: ViewModelProvider.Factory
    val routinesFactory: ViewModelProvider.Factory
    val studyFactory: ViewModelProvider.Factory
    val primaryChannelFactory: ViewModelProvider.Factory
    val tasteFactory: ViewModelProvider.Factory
    val modelUsageFactory: ViewModelProvider.Factory
    val agentFactory: ViewModelProvider.Factory
    val feedFactory: ViewModelProvider.Factory
    val libraryFactory: ViewModelProvider.Factory
    val computerFactory: ViewModelProvider.Factory
    val codeFactory: ViewModelProvider.Factory
    fun codeSessionFactory(id: Long): ViewModelProvider.Factory
}
