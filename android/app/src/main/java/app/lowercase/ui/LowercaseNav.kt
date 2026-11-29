package app.lowercase.ui

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.util.Consumer
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.navigation.navDeepLink
import app.lowercase.AppGraph
import app.lowercase.data.SeatCode

object Routes {
    const val SEAT = "seat?code={code}"
    const val THREAD = "thread"
    const val CALENDAR = "calendar"
    const val EXPENSES = "expenses"
    const val HOOD = "hood"

    /** Tabs shown once this device holds a seat. */
    val tabs = listOf(THREAD to "Thread", CALENDAR to "Calendar", EXPENSES to "Expenses", HOOD to "Under the hood")
}

@Composable
fun LowercaseNav(graph: AppGraph, navController: NavHostController = rememberNavController()) {
    // singleTask activity: links that arrive while running come through onNewIntent.
    val activity = LocalContext.current as? ComponentActivity
    DisposableEffect(activity, navController) {
        val listener = Consumer<Intent> { intent -> navController.handleDeepLink(intent) }
        activity?.addOnNewIntentListener(listener)
        onDispose { activity?.removeOnNewIntentListener(listener) }
    }

    val entry by navController.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val session by graph.session.flow.collectAsStateWithLifecycle()
    val showTabs = session.fid != null && route != Routes.SEAT

    Scaffold(
        bottomBar = {
            if (showTabs) {
                NavigationBar {
                    Routes.tabs.forEach { (tab, label) ->
                        NavigationBarItem(
                            selected = route == tab,
                            onClick = {
                                navController.navigate(tab) {
                                    popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = { Text(label.take(1)) },
                            label = { Text(label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = if (graph.session.hasFamily) Routes.THREAD else Routes.SEAT,
            modifier = Modifier.padding(padding),
        ) {
            composable(
                Routes.SEAT,
                arguments = listOf(navArgument("code") { type = NavType.StringType; nullable = true; defaultValue = null }),
                deepLinks = listOf(
                    navDeepLink { uriPattern = "lowercase://seat/{code}" },
                    navDeepLink { uriPattern = "https://${SeatCode.WEB_HOST}/seat/{code}" },
                ),
            ) { backStack ->
                SeatClaimScreen(
                    vm = viewModel(factory = graphFactory(graph) { SeatClaimViewModel(it) }),
                    linkCode = backStack.arguments?.getString("code"),
                    onClaimed = {
                        navController.navigate(Routes.THREAD) { popUpTo(0) { inclusive = true } }
                    },
                    onUnderTheHood = { navController.navigate(Routes.HOOD) },
                )
            }
            composable(Routes.THREAD) { ThreadScreen(viewModel(factory = graphFactory(graph) { ThreadViewModel(it) })) }
            composable(Routes.CALENDAR) { CalendarScreen(viewModel(factory = graphFactory(graph) { CalendarViewModel(it) })) }
            composable(Routes.EXPENSES) { ExpensesScreen(viewModel(factory = graphFactory(graph) { ExpensesViewModel(it) })) }
            composable(Routes.HOOD) { UnderTheHoodScreen(viewModel(factory = graphFactory(graph) { UnderTheHoodViewModel(it) })) }
        }
    }
}
