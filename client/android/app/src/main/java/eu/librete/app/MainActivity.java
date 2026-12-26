package eu.librete.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Keeps the intent small enough to pass on; no one shares a longer text on purpose. */
    private static final int MAX_LENGTH = 100_000;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Intent intent = getIntent();
        // Android starts the app with the same intent again when it is reopened from the
        // recent apps or restored: the text was already handled then.
        boolean again =
            savedInstanceState != null ||
            (intent != null && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0);
        if (isShare(intent)) {
            setIntent(again ? new Intent(Intent.ACTION_MAIN) : asLink(intent));
        }
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(isShare(intent) ? asLink(intent) : intent);
    }

    private static boolean isShare(Intent intent) {
        return intent != null && Intent.ACTION_SEND.equals(intent.getAction());
    }

    /**
     * Text shared from another app as a link, `librete://share?title=...&text=...`: the App
     * plugin hands links to the web app (`appUrlOpen`, see NativeService). It only fills in a
     * form there, so it does no harm if another app sends such a link itself.
     */
    private static Intent asLink(Intent intent) {
        Uri.Builder link = new Uri.Builder().scheme("librete").authority("share");
        append(link, "title", intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT));
        append(link, "text", intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
        return new Intent(Intent.ACTION_VIEW, link.build());
    }

    private static void append(Uri.Builder link, String name, CharSequence value) {
        if (value == null) return;
        link.appendQueryParameter(name, value.subSequence(0, Math.min(value.length(), MAX_LENGTH)).toString());
    }
}
