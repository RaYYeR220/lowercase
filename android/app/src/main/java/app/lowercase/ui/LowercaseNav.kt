package app.lowercase.ui

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.util.Consumer
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.navigation.navDeepLink
import app.lowercase.AppGraph
import app.lowercase.data.SeatCode
import app.lowercase.ui.theme.LowercaseTheme

object Routes {
    const val SEAT = "seat?code={code}"
    const val APP = "app"
    const val HOOD = "hood"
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

    fun toSeat() = navController.navigate("seat") {
        popUpTo(0) { inclusive = true }
        launchSingleTop = true
    }

    Box(Modifier.fillMaxSize().background(LowercaseTheme.colors.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
        NavHost(
            navController = navController,
            startDestination = if (graph.session.hasFamily) Routes.APP else Routes.SEAT,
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
                    onClaimed = { navController.navigate(Routes.APP) { popUpTo(0) { inclusive = true } } },
                    onUnderTheHood = { navController.navigate(Routes.HOOD) },
                )
            }
            composable(Routes.APP) {
                AppShell(graph, onUnderTheHood = { navController.navigate(Routes.HOOD) }, onLeft = ::toSeat)
            }
            composable(Routes.HOOD) {
                UnderTheHoodScreen(viewModel(factory = graphFactory(graph) { UnderTheHoodViewModel(it) }), onClose = { navController.popBackStack() })
            }
        }
    }
}
