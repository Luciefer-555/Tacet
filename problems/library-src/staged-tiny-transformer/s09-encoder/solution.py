def encoder_block(X, params, heads, mask):
    attended = multi_head_attention(X, params, heads, mask)
    X1 = add_and_norm(X, attended, params["gamma1"], params["beta1"])
    ff = feed_forward(X1, params["W1"], params["b1"], params["W2"], params["b2"])
    return add_and_norm(X1, ff, params["gamma2"], params["beta2"])
