package gg.rare.squadsync.bgmi;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

/** Opens BGMI (com.pubg.imobile) and closes itself; nothing is shown. */
public class LaunchBgmiActivity extends Activity {
    private static final String BGMI = "com.pubg.imobile";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent game = getPackageManager().getLaunchIntentForPackage(BGMI);
        if (game != null) {
            game.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(game);
        } else {
            Toast.makeText(this, "BGMI is not installed on this phone", Toast.LENGTH_LONG).show();
        }
        finish();
    }
}
