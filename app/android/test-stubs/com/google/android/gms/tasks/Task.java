package com.google.android.gms.tasks;

/** For test-java.sh only: the signatures the app uses of play-services-tasks. */
public abstract class Task<TResult> {

    public abstract Task<TResult> addOnSuccessListener(OnSuccessListener<? super TResult> listener);

    public abstract Task<TResult> addOnFailureListener(OnFailureListener listener);
}
