package androidx.activity.result;

/** For test-java.sh only: the signatures the app uses of androidx.activity. */
public interface ActivityResultCallback<O> {

    void onActivityResult(O result);
}
